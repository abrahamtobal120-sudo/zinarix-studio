import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  UNITY_BUILD_CS,
  UNITY_TEMP_DIR,
  compareVersions,
  describeEngineResult,
  engineHints,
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
  unrealPackageArgs,
  type EngineInstall,
} from '../src/shared/engineBuild.js';
import { EngineService } from '../src/main/games/engines.js';
import { GodotService } from '../src/main/games/godot.js';
import { gamePreview, runGameTool } from '../src/main/games/gameTools.js';

/**
 * 0C.5 (plan "lo que le falta"): Unity and Unreal detected, checked and built with their
 * command line tools. The engines are fakes: small Node programs placed where Unity Hub and
 * the Epic launcher put the real ones, which read the same arguments, print logs like the
 * real tools (C# / MSVC errors, the build report) and write the game files.
 */

const tmps: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'zx-engines-'));
  tmps.push(d);
  return d;
};
afterAll(() => {
  for (const d of tmps)
    rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

const win = process.platform === 'win32';
const exe = (n: string) => (win ? `${n}.exe` : n);
const write = (p: string, text: string) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};
/** Fakes are Node scripts: spawn them with Node, like the real program with its arguments. */
const launch = (file: string, args: string[]) => ({
  file: process.execPath,
  args: [file, ...args],
});

// ───────────────────────── fake engines ─────────────────────────

/** Unity -batchmode: compiles Assets/**.cs ("BROKEN" in a file = an error), runs ZinarixBuild.Build. */
const FAKE_UNITY = String.raw`
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const arg = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const proj = arg('-projectPath');
const log = (s) => process.stdout.write(s + '\n');
fs.writeFileSync(path.join(proj, 'last-args.json'), JSON.stringify(a));
if (!a.includes('-batchmode') || arg('-logFile') !== '-') { log('bad args'); process.exit(64); }
log('[Licensing::Module] Successfully connected to: "LicensingClient"');
log('Unity Editor version:    2022.3.10f1');
if (fs.existsSync(path.join(proj, 'Temp', 'UnityLockfile.fake'))) {
  log('It looks like another Unity instance is running with this project open.');
  log('Multiple Unity instances cannot open the same project.');
  process.exit(1);
}
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.cs')) files.push(p); } };
walk(path.join(proj, 'Assets'));
// Like Unity, generate .meta files next to new assets.
for (const f of files) if (!fs.existsSync(f + '.meta')) fs.writeFileSync(f + '.meta', 'guid: 1');
const tmpDir = path.join(proj, 'Assets', 'ZinarixBuildTemp');
if (fs.existsSync(tmpDir) && !fs.existsSync(tmpDir + '.meta')) fs.writeFileSync(tmpDir + '.meta', 'guid: 2');
let errors = 0;
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((l, i) => {
    const rel = path.relative(proj, f).split(path.sep).join('/');
    if (l.includes('BROKEN')) { errors++; log(rel + '(' + (i + 1) + ',' + (l.indexOf('BROKEN') + 1) + '): error CS0103: The name \'BROKEN\' does not exist in the current context'); }
    if (l.includes('OLDAPI')) log(rel + '(' + (i + 1) + ',1): warning CS0618: \'OLDAPI\' is obsolete');
  });
}
if (errors) { log('Scripts have compiler errors.'); process.exit(1); }
if (fs.existsSync(path.join(proj, 'Assets', 'SLOW.txt'))) { setInterval(() => log('Importing…'), 200); return; }
const method = arg('-executeMethod');
if (!method) { log('Exiting batchmode successfully now!'); process.exit(0); }
if (method !== 'ZinarixBuild.Build') { log('executeMethod class not found'); process.exit(1); }
const script = path.join(tmpDir, 'Editor', 'ZinarixBuild.cs');
if (!fs.existsSync(script) || !fs.readFileSync(script, 'utf8').includes('public static void Build()')) {
  log("executeMethod class 'ZinarixBuild' could not be found."); process.exit(1);
}
if (fs.existsSync(path.join(proj, 'Assets', 'NOSCENES.txt'))) {
  log('ZINARIX: there are no scenes enabled in File > Build Settings.'); process.exit(2);
}
const out = arg('-zxOut');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, 'game for ' + arg('-zxTarget') + (arg('-zxDev') === '1' ? ' (development)' : ''));
log('Build Finished, Result: Success.');
log('ZINARIX_RESULT {"result":"Succeeded","errors":0,"warnings":1,"size":5242880,"seconds":12,"scenes":2}');
process.exit(0);
`;

/** UnrealBuildTool: "BROKEN" in a .cpp = an MSVC error with the absolute path. */
const FAKE_UBT = String.raw`
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const pj = (a.find((x) => x.startsWith('-Project=')) || '').slice(9);
const log = (s) => process.stdout.write(s + '\n');
fs.writeFileSync(path.join(path.dirname(pj), 'ubt-args.json'), JSON.stringify(a));
if (!fs.existsSync(pj)) { log('ERROR: Unable to find project'); process.exit(5); }
log('Using bundled DotNet SDK version: 8.0.300');
log('Building ' + a[0] + '...');
const src = path.join(path.dirname(pj), 'Source');
let bad = 0;
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(cpp|h)$/.test(p)) {
  fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (l.includes('BROKEN')) { bad++; log(p + '(' + (i + 1) + '): error C2065: \'BROKEN\': undeclared identifier'); } });
} } };
walk(src);
if (bad) { log('Result: Failed (OtherCompilationError)'); process.exit(6); }
log('Result: Succeeded');
process.exit(0);
`;

/** AutomationTool BuildCookRun: writes <archive>/<Platform>/<Game>.exe. */
const FAKE_UAT = String.raw`
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const val = (n) => (a.find((x) => x.toLowerCase().startsWith('-' + n.toLowerCase() + '=')) || '').split('=').slice(1).join('=');
const log = (s) => process.stdout.write(s + '\n');
const pj = val('project');
fs.writeFileSync(path.join(path.dirname(pj), 'uat-args.json'), JSON.stringify(a));
if (a[0] !== 'BuildCookRun') { log('No command'); process.exit(1); }
log('Parsing command line: ' + a.join(' '));
if (fs.existsSync(path.join(path.dirname(pj), 'Content', 'BADASSET.txt'))) {
  log('LogCook: Error: Failed to load /Game/Maps/Broken (missing asset)');
  log('AutomationTool exiting with ExitCode=25 (Error_UnknownCookFailure)');
  process.exit(25);
}
const dir = path.join(val('archivedirectory'), val('platform') === 'Win64' ? 'Windows' : val('platform'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, path.basename(pj, '.uproject') + '.exe'), 'game ' + val('clientconfig'));
log('BUILD SUCCESSFUL');
log('AutomationTool exiting with ExitCode=0 (Success)');
process.exit(0);
`;

function fakeUnityHub(versions: string[]): string {
  const hub = join(tmp(), 'Hub', 'Editor');
  for (const v of versions) {
    const p =
      process.platform === 'win32'
        ? join(hub, v, 'Editor', 'Unity.exe')
        : process.platform === 'darwin'
          ? join(hub, v, 'Unity.app', 'Contents', 'MacOS', 'Unity')
          : join(hub, v, 'Editor', 'Unity');
    write(p, FAKE_UNITY);
  }
  return hub;
}

function fakeUnreal(version: string, base = tmp()): string {
  const root = join(base, `UE_${version.split('.').slice(0, 2).join('.')}`);
  const [maj, min, pat] = version.split('.').map(Number);
  write(
    join(root, 'Engine', 'Build', 'Build.version'),
    JSON.stringify({
      MajorVersion: maj,
      MinorVersion: min,
      PatchVersion: pat,
      BranchName: '++UE5+Release',
    }),
  );
  const dn = join(root, 'Engine', 'Binaries', 'DotNET');
  write(join(dn, 'UnrealBuildTool', exe('UnrealBuildTool')), FAKE_UBT);
  write(join(dn, 'AutomationTool', exe('AutomationTool')), FAKE_UAT);
  return base;
}

function unityProject(root: string, dir: string, version = '2022.3.10f1'): string {
  const p = join(root, dir);
  write(
    join(p, 'ProjectSettings', 'ProjectVersion.txt'),
    `m_EditorVersion: ${version}\nm_EditorVersionWithRevision: ${version} (abc)\n`,
  );
  write(
    join(p, 'Assets', 'Scripts', 'Player.cs'),
    'using UnityEngine;\npublic class Player : MonoBehaviour {\n  void Update() { }\n}\n',
  );
  return p;
}

function unrealProject(root: string, dir: string, opts: { cpp: boolean; engine?: string }): string {
  const p = join(root, dir);
  write(
    join(p, 'Shooter.uproject'),
    JSON.stringify({
      FileVersion: 3,
      EngineAssociation: opts.engine ?? '5.4',
      Modules: opts.cpp ? [{ Name: 'Shooter', Type: 'Runtime' }] : [],
    }),
  );
  write(join(p, 'Content', 'Maps', 'Main.umap'), 'x');
  if (opts.cpp) {
    write(
      join(p, 'Source', 'ShooterEditor.Target.cs'),
      'public class ShooterEditorTarget : TargetRules {}',
    );
    write(join(p, 'Source', 'Shooter.Target.cs'), 'public class ShooterTarget : TargetRules {}');
    write(
      join(p, 'Source', 'Shooter', 'Shooter.cpp'),
      '#include "Shooter.h"\nint F() { return 1; }\n',
    );
  }
  return p;
}

// ───────────────────────── pure parts ─────────────────────────

describe('engine logs and arguments', () => {
  it('reads C#, MSVC, clang, Unreal Header Tool, linker and log-category errors', () => {
    const proj = 'C:\\Work\\MyGame';
    const log = [
      'Assets/Scripts/Player.cs(12,5): error CS1002: ; expected',
      'Assets/Scripts/Player.cs(12,5): error CS1002: ; expected',
      'Assets/Scripts/Old.cs(3,1): warning CS0618: Foo is obsolete',
      "C:\\Work\\MyGame\\Source\\MyGame\\Hero.cpp(40): error C2065: 'Speed': undeclared identifier",
      '  1>C:\\Work\\MyGame\\Source\\MyGame\\Hero.h(7,3): fatal error C1083: Cannot open include file',
      "C:\\Work\\MyGame\\Source\\MyGame\\Hero.h(10): Error: Missing ';' in 'UPROPERTY'",
      "/Users/a/MyGame/Source/MyGame/Hero.cpp:12:9: error: use of undeclared identifier 'x'",
      'Hero.cpp.obj : error LNK2019: unresolved external symbol "void F()"',
      '[2026.11.30-10.00.00:000][  0]LogCook: Error: Failed to load /Game/Maps/Broken',
      'LogInit: Warning: Incompatible or missing module',
      'Scripts have compiler errors.',
      'Build Finished, Result: Failure.',
      'just a line with error in it',
    ].join('\r\n');
    const ps = parseEngineLog(log, proj);
    const cs = ps.find((p) => p.code === 'CS1002')!;
    expect(cs).toMatchObject({
      severity: 'error',
      file: 'Assets/Scripts/Player.cs',
      line: 12,
      col: 5,
      count: 2,
    });
    expect(ps.find((p) => p.code === 'C2065')).toMatchObject({
      file: 'Source/MyGame/Hero.cpp',
      line: 40,
    });
    expect(ps.find((p) => p.code === 'C1083')).toMatchObject({
      file: 'Source/MyGame/Hero.h',
      line: 7,
      col: 3,
    });
    expect(ps.find((p) => p.message.startsWith('Missing'))).toMatchObject({
      file: 'Source/MyGame/Hero.h',
      line: 10,
    });
    expect(ps.find((p) => p.message.includes("undeclared identifier 'x'"))).toMatchObject({
      file: '/Users/a/MyGame/Source/MyGame/Hero.cpp',
      line: 12,
      col: 9,
    });
    expect(ps.find((p) => p.code === 'LNK2019')?.file).toBe('');
    expect(ps.some((p) => p.message.startsWith('Failed to load /Game/Maps/Broken'))).toBe(true);
    expect(ps.find((p) => p.message.startsWith('Incompatible'))?.severity).toBe('warning');
    // The summary line only repeats the errors above.
    expect(ps.some((p) => p.message === 'Scripts have compiler errors.')).toBe(false);
    expect(parseEngineLog('Scripts have compiler errors.')[0]?.severity).toBe('error');
    expect(ps.some((p) => p.message.includes('with error in it'))).toBe(false);
    // Errors first.
    const firstWarn = ps.findIndex((p) => p.severity === 'warning');
    expect(ps.slice(firstWarn).every((p) => p.severity === 'warning')).toBe(true);
  });

  it('picks the engine version that fits the project', () => {
    const mk = (version: string, id?: string): EngineInstall => ({
      kind: 'unreal',
      version,
      path: `/e/${version}`,
      source: 'default',
      ...(id ? { id } : {}),
    });
    const list = [mk('5.3.2'), mk('5.4.4'), mk('5.5.0'), mk('5.6.0', '{ABCD-1234}')];
    expect(matchEngine(list, '5.4')).toMatchObject({ install: { version: '5.4.4' }, exact: true });
    expect(matchEngine(list, '5.2')).toMatchObject({ install: { version: '5.6.0' }, exact: false });
    expect(matchEngine(list, '{abcd-1234}')).toMatchObject({
      install: { version: '5.6.0' },
      exact: true,
    });
    expect(matchEngine(list, '')).toMatchObject({ install: { version: '5.6.0' }, exact: true });
    expect(matchEngine([], '5.4')).toBeNull();
    const u = (v: string): EngineInstall => ({ kind: 'unity', version: v, path: v, source: 'hub' });
    const uni = [u('2022.3.9f1'), u('2022.3.10f1'), u('6000.0.23f1')];
    expect(matchEngine(uni, '2022.3.10f1')).toMatchObject({
      install: { version: '2022.3.10f1' },
      exact: true,
    });
    // Same stream, other patch: usable, flagged.
    expect(matchEngine(uni, '2022.3.40f1')).toMatchObject({
      install: { version: '2022.3.10f1' },
      exact: false,
    });
    expect(compareVersions('2022.3.10f1', '2022.3.9f1')).toBeLessThan(0);
  });

  it('reads the engine registries', () => {
    expect(parseBuildVersion('{"MajorVersion":5,"MinorVersion":4,"PatchVersion":4}')).toBe('5.4.4');
    expect(parseBuildVersion('nope')).toBe('');
    expect(
      parseLauncherInstalled(
        JSON.stringify({
          InstallationList: [
            { InstallLocation: 'C:\\Program Files\\Epic Games\\UE_5.4', AppName: 'UE_5.4' },
            { InstallLocation: 'C:\\Games\\Fortnite', AppName: 'Fortnite' },
          ],
        }),
      ),
    ).toEqual([{ version: '5.4', path: 'C:\\Program Files\\Epic Games\\UE_5.4' }]);
    expect(parseInstallIni('[Installations]\r\n{A-B}=/home/u/UnrealEngine\n[Other]\nx=y')).toEqual({
      '{A-B}': '/home/u/UnrealEngine',
    });
    expect(
      parseRegBuilds(
        '\r\nHKEY_CURRENT_USER\\Software\\Epic Games\\Unreal Engine\\Builds\r\n    {6C1E-77}    REG_SZ    D:/UE/Source5\r\n',
      ),
    ).toEqual({ '{6C1E-77}': 'D:/UE/Source5' });
  });

  it('builds the Unity and Unreal command lines', () => {
    expect(unityArgs('/p', { action: 'check' })).toEqual([
      '-batchmode',
      '-nographics',
      '-quit',
      '-projectPath',
      '/p',
      '-logFile',
      '-',
    ]);
    const b = unityArgs(
      '/p',
      { action: 'build', target: 'android', development: true },
      '/p/Builds/Android/G.apk',
    );
    expect(b).toEqual(
      expect.arrayContaining([
        '-buildTarget',
        'Android',
        '-executeMethod',
        'ZinarixBuild.Build',
        '-zxTarget',
        'Android',
        '-zxOut',
        '/p/Builds/Android/G.apk',
        '-zxDev',
        '1',
      ]),
    );
    expect(unityOutRel('windows', 'My Game!')).toBe('Builds/Windows/My_Game.exe');
    expect(unityOutRel('webgl', 'x')).toBe('Builds/WebGL');
    expect(unrealCompileArgs('/p/G.uproject', 'G', 'linux')).toEqual([
      'GEditor',
      'Linux',
      'Development',
      '-Project=/p/G.uproject',
      '-WaitMutex',
      '-NoHotReloadFromIDE',
      '-utf8output',
    ]);
    const pk = unrealPackageArgs(
      '/p/G.uproject',
      { action: 'build', target: 'windows', cpp: false },
      '/p/Builds/Win64',
    );
    expect(pk[0]).toBe('BuildCookRun');
    expect(pk).toEqual(
      expect.arrayContaining([
        '-platform=Win64',
        '-clientconfig=Shipping',
        '-cook',
        '-pak',
        '-archive',
        '-archivedirectory=/p/Builds/Win64',
        '-unattended',
      ]),
    );
    expect(pk).not.toContain('-build');
    expect(
      unrealPackageArgs(
        '/p/G.uproject',
        { action: 'build', target: 'linux', cpp: true, development: true },
        '/a',
      ),
    ).toEqual(expect.arrayContaining(['-build', '-clientconfig=Development', '-platform=Linux']));
    // The build script reads the same arguments it is given.
    for (const a of [
      '-zxTarget',
      '-zxOut',
      '-zxDev',
      'BuildPipeline.BuildPlayer',
      'EditorBuildSettings.scenes',
      'EditorApplication.Exit',
    ])
      expect(UNITY_BUILD_CS).toContain(a);
    expect(
      parseUnityResult(
        'x\nZINARIX_RESULT {"result":"Failed","errors":3,"warnings":0,"size":0,"seconds":2}\nmore',
      ),
    ).toMatchObject({ result: 'Failed', errors: 3 });
    expect(parseUnityResult('nothing')).toBeNull();
  });

  it('turns known setup problems into advice', () => {
    expect(
      engineHints('No valid Unity Editor license found. Please activate your license.', 'unity')[0],
    ).toMatch(/licencia/);
    expect(
      engineHints(
        'It looks like another Unity instance is running with this project open.',
        'unity',
      )[0],
    ).toMatch(/ciérralo/);
    expect(engineHints('Error: Build target platform is not supported', 'unity')[0]).toMatch(
      /Build Support/,
    );
    expect(engineHints('Visual Studio 2022 or newer must be installed', 'unreal')[0]).toMatch(
      /C\+\+/,
    );
    expect(engineHints('Unable to build while Live Coding is active', 'unreal')[0]).toMatch(
      /Live Coding/,
    );
    expect(engineHints('all good', 'unreal')).toEqual([]);
  });
});

// ───────────────────────── service with fake engines ─────────────────────────

describe('Unity with a fake editor', () => {
  const hub = fakeUnityHub(['2021.3.5f1', '2022.3.10f1']);
  const svc = () =>
    new EngineService({
      unityHubDirs: [hub],
      unrealDirs: [],
      launch,
      env: {},
      regBuilds: async () => '',
    });

  it('finds the Unity Hub editors and the user pick', async () => {
    const s = svc();
    const st = await s.status();
    expect(st.unity.map((e) => e.version).sort()).toEqual(['2021.3.5f1', '2022.3.10f1']);
    const cfg = join(tmp(), 'engines.json');
    const other = fakeUnityHub(['6000.0.23f1']);
    const picked = join(other, '6000.0.23f1', 'Editor', exe('Unity'));
    const s2 = new EngineService({
      unityHubDirs: [hub],
      unrealDirs: [],
      launch,
      env: {},
      configFile: cfg,
    });
    if (existsSync(picked)) {
      const after = await s2.setCustom('unity', picked);
      expect(after.unity[0]).toMatchObject({ version: '6000.0.23f1', source: 'custom' });
      // Remembered by a new service with the same config file.
      const s3 = new EngineService({
        unityHubDirs: [],
        unrealDirs: [],
        launch,
        env: {},
        configFile: cfg,
      });
      expect(s3.unityEditors()[0]?.version).toBe('6000.0.23f1');
      expect((await s3.setCustom('unity', null)).unity).toEqual([]);
    }
    await expect(s2.setCustom('unity', join(hub, 'nope.exe'))).rejects.toThrow(/no existe/);
  });

  it('checks a project: compiles clean, then reports the C# error with file:line', async () => {
    const root = tmp();
    const proj = unityProject(root, 'MyUnity');
    const p = { kind: 'unity' as const, dir: 'MyUnity', name: 'MyUnity', version: '2022.3.10f1' };
    const s = svc();
    const chunks: string[] = [];
    const ok = await s.build('k', root, p, { action: 'check' }, (c) => chunks.push(c));
    expect(ok).toMatchObject({
      ok: true,
      kind: 'unity',
      action: 'check',
      exitCode: 0,
      engine: 'Unity 2022.3.10f1',
      hints: [],
    });
    expect(chunks.join('')).toContain('Exiting batchmode successfully');
    const args = JSON.parse(readFileSync(join(proj, 'last-args.json'), 'utf8')) as string[];
    expect(args).toEqual([
      '-batchmode',
      '-nographics',
      '-quit',
      '-projectPath',
      proj,
      '-logFile',
      '-',
    ]);

    write(
      join(proj, 'Assets', 'Scripts', 'Enemy.cs'),
      'public class Enemy {\n  int hp = BROKEN;\n  int x = OLDAPI;\n}\n',
    );
    const bad = await s.build('k', root, p, { action: 'check' });
    expect(bad.ok).toBe(false);
    expect(bad.exitCode).toBe(1);
    expect(bad.problems[0]).toMatchObject({
      severity: 'error',
      file: 'Assets/Scripts/Enemy.cs',
      line: 2,
      col: 12,
      code: 'CS0103',
    });
    expect(bad.problems.some((x) => x.severity === 'warning' && x.code === 'CS0618')).toBe(true);
    const text = describeEngineResult(bad, p.dir);
    expect(text).toMatch(/Unity compile check FAILED/);
    expect(text).toContain('error: MyUnity/Assets/Scripts/Enemy.cs:2:12: CS0103');
  });

  it('builds a player with the temporary script and leaves the project as it was', async () => {
    const root = tmp();
    const proj = unityProject(root, 'Game');
    // A script left by an interrupted build is removed before starting.
    write(join(proj, 'Assets', UNITY_TEMP_DIR, 'Editor', 'Old.cs'), 'BROKEN');
    const p = { kind: 'unity' as const, dir: 'Game', name: 'Space Race', version: '2022.3.10f1' };
    const r = await svc().build('b', root, p, {
      action: 'build',
      target: 'windows',
      development: true,
    });
    expect(r.ok).toBe(true);
    expect(r.outPath).toBe('Game/Builds/Windows/Space_Race.exe');
    expect(readFileSync(join(root, r.outPath!), 'utf8')).toBe(
      'game for StandaloneWindows64 (development)',
    );
    expect(r.note).toMatch(/Succeeded, 0 errors, 1 warnings, 5\.0 MB/);
    expect(existsSync(join(proj, 'Assets', UNITY_TEMP_DIR))).toBe(false);
    expect(existsSync(join(proj, 'Assets', `${UNITY_TEMP_DIR}.meta`))).toBe(false);
    const args = JSON.parse(readFileSync(join(proj, 'last-args.json'), 'utf8')) as string[];
    expect(args).toEqual(
      expect.arrayContaining(['-buildTarget', 'Win64', '-executeMethod', 'ZinarixBuild.Build']),
    );

    // No scenes in Build Settings: a clear error, and the script is still cleaned up.
    write(join(proj, 'Assets', 'NOSCENES.txt'), '');
    const none = await svc().build('b', root, p, { action: 'build', target: 'webgl' });
    expect(none.ok).toBe(false);
    expect(none.problems[0]?.message).toMatch(/no scenes enabled/);
    expect(none.outPath).toBeUndefined();
    expect(existsSync(join(proj, 'Assets', UNITY_TEMP_DIR))).toBe(false);
  });

  it('warns about another version, the open editor, and can be stopped', async () => {
    const root = tmp();
    const proj = unityProject(root, 'Old', '2022.3.40f1');
    const p = { kind: 'unity' as const, dir: 'Old', name: 'Old', version: '2022.3.40f1' };
    write(join(proj, 'Temp', 'UnityLockfile.fake'), '');
    const r = await svc().build('x', root, p, { action: 'check' });
    expect(r.ok).toBe(false);
    expect(r.engine).toBe('Unity 2022.3.10f1');
    expect(r.hints.join('\n')).toMatch(/2022\.3\.40f1/);
    expect(r.hints.join('\n')).toMatch(/abierto en el editor/);
    rmSync(join(proj, 'Temp'), { recursive: true });

    write(join(proj, 'Assets', 'SLOW.txt'), '');
    const s = svc();
    const run = s.build('slow', root, p, { action: 'check' });
    await new Promise((ok) => setTimeout(ok, 600));
    expect(s.isRunning('slow')).toBe(true);
    await expect(s.build('slow', root, p, { action: 'check' })).rejects.toThrow(/en curso/);
    expect(s.stop('slow')).toBe(true);
    const stopped = await run;
    expect(stopped).toMatchObject({ ok: false, stopped: true });
    expect(s.isRunning('slow')).toBe(false);
  });

  it('explains when Unity is not installed or the target is not possible', async () => {
    const root = tmp();
    unityProject(root, 'U');
    const none = new EngineService({ unityHubDirs: [], unrealDirs: [], launch, env: {} });
    const p = { kind: 'unity' as const, dir: 'U', name: 'U', version: '2022.3.10f1' };
    await expect(none.build('k', root, p, { action: 'check' })).rejects.toThrow(
      /No encontré Unity instalado.*2022\.3\.10f1/,
    );
    await expect(
      svc().build('k', root, { ...p, kind: 'unreal' }, { action: 'build', target: 'webgl' }),
    ).rejects.toThrow(/no compila para "webgl"/);
    await expect(
      svc().build('k', root, { ...p, dir: '../x' }, { action: 'check' }),
    ).rejects.toThrow(/no válida/);
  });
});

describe('Unreal with a fake engine', () => {
  const base = fakeUnreal('5.4.4');
  fakeUnreal('5.3.2', base);
  const svc = (extra: Partial<ConstructorParameters<typeof EngineService>[0]> = {}) =>
    new EngineService({
      unityHubDirs: [],
      unrealDirs: [base],
      launch,
      env: {},
      regBuilds: async () => '',
      ...extra,
    });

  it('finds the engines with their version, source builds by GUID and $ZINARIX_UNREAL', async () => {
    const st = await svc().status();
    expect(st.unreal.map((e) => e.version).sort()).toEqual(['5.3.2', '5.4.4']);
    const src = fakeUnreal('5.6.1');
    const srcRoot = join(src, 'UE_5.6');
    const s = svc({
      platform: 'win32',
      regBuilds: async () => `\r\n    {AAAA-1111}    REG_SZ    ${srcRoot}\r\n`,
    });
    const list = await s.unrealEngines();
    expect(list.find((e) => e.id === '{AAAA-1111}')).toMatchObject({
      version: '5.6.1',
      source: 'registry',
    });
    expect(matchEngine(list, '{AAAA-1111}')?.install.path).toBe(srcRoot);
    const viaEnv = svc({ unrealDirs: [], env: { ZINARIX_UNREAL: join(base, 'UE_5.3') } });
    expect((await viaEnv.unrealEngines())[0]).toMatchObject({ version: '5.3.2', source: 'env' });
  });

  it('compiles the C++ with UnrealBuildTool and reads the MSVC error', async () => {
    const root = tmp();
    const proj = unrealProject(root, 'Shooter', { cpp: true });
    const p = {
      kind: 'unreal' as const,
      dir: 'Shooter',
      name: 'Shooter',
      version: '5.4',
      file: 'Shooter.uproject',
    };
    const ok = await svc().build('u', root, p, { action: 'check' });
    expect(ok).toMatchObject({ ok: true, engine: 'Unreal 5.4.4', exitCode: 0 });
    const args = JSON.parse(readFileSync(join(proj, 'ubt-args.json'), 'utf8')) as string[];
    expect(args[0]).toBe('ShooterEditor');
    expect(args).toContain(`-Project=${join(proj, 'Shooter.uproject')}`);
    expect(args).toContain('-WaitMutex');

    write(join(proj, 'Source', 'Shooter', 'Hero.cpp'), 'void Tick() {\n  float s = BROKEN;\n}\n');
    const bad = await svc().build('u', root, p, { action: 'check' });
    expect(bad.ok).toBe(false);
    expect(bad.exitCode).toBe(6);
    expect(bad.problems[0]).toMatchObject({
      severity: 'error',
      file: 'Source/Shooter/Hero.cpp',
      line: 2,
      code: 'C2065',
    });
  });

  it('packages with AutomationTool BuildCookRun (Blueprint-only too) and reports a cook error', async () => {
    const root = tmp();
    const proj = unrealProject(root, 'BP', { cpp: false, engine: '5.3' });
    const p = {
      kind: 'unreal' as const,
      dir: 'BP',
      name: 'Shooter',
      version: '5.3',
      file: 'Shooter.uproject',
    };
    // Blueprint-only: nothing to compile, said plainly without starting the engine.
    const chk = await svc().build('p', root, p, { action: 'check' });
    expect(chk).toMatchObject({ ok: true, seconds: 0 });
    expect(chk.note).toMatch(/solo de Blueprints/);
    expect(existsSync(join(proj, 'ubt-args.json'))).toBe(false);

    const host =
      process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
    const r = await svc().build('p', root, p, { action: 'build' });
    expect(r).toMatchObject({ ok: true, engine: 'Unreal 5.3.2', target: host });
    const plat = host === 'windows' ? 'Win64' : host === 'mac' ? 'Mac' : 'Linux';
    expect(r.outPath).toBe(`BP/Builds/${plat}`);
    const args = JSON.parse(readFileSync(join(proj, 'uat-args.json'), 'utf8')) as string[];
    expect(args).toEqual(
      expect.arrayContaining([
        'BuildCookRun',
        `-platform=${plat}`,
        '-clientconfig=Shipping',
        '-cook',
        '-pak',
        '-archive',
      ]),
    );
    expect(args).not.toContain('-build');
    expect(r.note).toMatch(/Blueprints/);

    write(join(proj, 'Content', 'BADASSET.txt'), '');
    const bad = await svc().build('p', root, p, { action: 'build', development: true });
    expect(bad).toMatchObject({ ok: false, exitCode: 25 });
    expect(bad.problems[0]?.message).toMatch(/Failed to load \/Game\/Maps\/Broken/);
    expect(bad.outPath).toBeUndefined();
  });

  it('refuses targets this computer cannot build for Unreal', async () => {
    const root = tmp();
    unrealProject(root, 'X', { cpp: false });
    const p = {
      kind: 'unreal' as const,
      dir: 'X',
      name: 'Shooter',
      version: '5.4',
      file: 'Shooter.uproject',
    };
    if (process.platform !== 'darwin')
      await expect(svc().build('t', root, p, { action: 'build', target: 'ios' })).rejects.toThrow(
        /Mac/,
      );
    else
      await expect(
        svc().build('t', root, p, { action: 'build', target: 'windows' }),
      ).rejects.toThrow(/Windows/);
    const none = new EngineService({
      unityHubDirs: [],
      unrealDirs: [],
      launch,
      env: {},
      regBuilds: async () => '',
    });
    await expect(none.build('t', root, p, { action: 'check' })).rejects.toThrow(
      /No encontré Unreal Engine/,
    );
  });
});

describe('engine_build AI tool and game_info', () => {
  const hub = fakeUnityHub(['2022.3.10f1']);
  const base = fakeUnreal('5.4.4');
  const engines = new EngineService({
    unityHubDirs: [hub],
    unrealDirs: [base],
    launch,
    env: {},
    regBuilds: async () => '',
  });
  const g = new GodotService(tmp());

  it('asks before building, with what it will do', () => {
    const check = gamePreview('engine_build', { action: 'check', project: 'MyUnity' });
    expect(check).toMatchObject({ risk: 'medium', allowKey: 'engine_build:MyUnity:check:' });
    expect((check as { action: string }).action).toMatch(/revisar/);
    const build = gamePreview('engine_build', {
      action: 'build',
      target: 'android',
      development: true,
    });
    expect((build as { action: string }).action).toMatch(/para android \(development\)/);
    expect(gamePreview('engine_build', { action: 'run' })).toEqual({
      error: expect.stringMatching(/action/),
    });
    expect(gamePreview('engine_build', { action: 'build', target: 'ps5' })).toEqual({
      error: expect.stringMatching(/target/),
    });
    expect(gamePreview('engine_build', { action: 'check', project: '../out' })).toEqual({
      error: expect.any(String),
    });
  });

  it('lists the engines in game_info and checks / builds through the tool', async () => {
    const root = tmp();
    unityProject(root, 'MyUnity');
    unrealProject(root, 'Shooter', { cpp: true, engine: '5.4' });
    const info = await runGameTool(g, undefined, 'game_info', {}, root, undefined, engines);
    expect(info.content).toMatch(/Unity project "MyUnity" in "MyUnity" \(2022\.3\.10f1\)/);
    expect(info.content).toMatch(/Unity to use: 2022\.3\.10f1 at /);
    expect(info.content).toMatch(/Unreal to use: 5\.4\.4 at /);
    expect(info.content).toMatch(/engine_build checks and builds it/);

    const many = await runGameTool(
      g,
      undefined,
      'engine_build',
      { action: 'check' },
      root,
      undefined,
      engines,
    );
    expect(many).toMatchObject({
      ok: false,
      content: expect.stringMatching(/Several Unity \/ Unreal projects/),
    });

    write(join(root, 'MyUnity', 'Assets', 'Scripts', 'Bad.cs'), 'class Bad { int a = BROKEN; }');
    const bad = await runGameTool(
      g,
      undefined,
      'engine_build',
      { action: 'check', project: 'MyUnity' },
      root,
      undefined,
      engines,
    );
    expect(bad.ok).toBe(false);
    expect(bad.summary).toBe('1 errores');
    expect(bad.content).toContain('error: MyUnity/Assets/Scripts/Bad.cs:1:21: CS0103');
    rmSync(join(root, 'MyUnity', 'Assets', 'Scripts', 'Bad.cs'));

    const built = await runGameTool(
      g,
      undefined,
      'engine_build',
      { action: 'build', project: 'MyUnity', target: 'linux' },
      root,
      undefined,
      engines,
    );
    expect(built).toMatchObject({
      ok: true,
      summary: 'compilado en MyUnity/Builds/Linux/MyUnity.x86_64',
    });
    expect(existsSync(join(root, 'MyUnity', 'Builds', 'Linux', 'MyUnity.x86_64'))).toBe(true);

    const ue = await runGameTool(
      g,
      undefined,
      'engine_build',
      { action: 'check', project: 'Shooter' },
      root,
      undefined,
      engines,
    );
    expect(ue).toMatchObject({ ok: true, summary: 'sin errores' });
    expect(ue.content).toMatch(/Unreal compile check OK .*engine Unreal 5\.4\.4/);

    const noEngines = await runGameTool(
      g,
      undefined,
      'engine_build',
      { action: 'check', project: 'Shooter' },
      root,
    );
    expect(noEngines.ok).toBe(false);
  });
});
