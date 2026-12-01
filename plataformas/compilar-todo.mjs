// Builds every Zinarix app, each one into ITS OWN folder:
//
//   plataformas/windows/salida         Zinarix Studio for Windows (installer .exe + .zip)
//   plataformas/mac/salida             Zinarix Studio for Mac (.dmg)            ← GitHub (needs a Mac)
//   plataformas/android/salida         Zinarix Remote for Android phones (.apk)
//   plataformas/android-tablet/salida  Zinarix Studio for Android tablets (.apk)
//   plataformas/ipad/salida            Zinarix Studio for iPad                  ← GitHub (needs a Mac)
//   plataformas/iphone/salida          Zinarix Remote for iPhone                ← GitHub (needs a Mac)
//
// On Windows it builds Windows, Android and the Android tablet here. Mac, iPad and iPhone
// need Apple's tools, so with --nube it starts the "Todas las plataformas" workflow on
// GitHub (.github/workflows/plataformas.yml), waits for it and downloads each app into its
// folder. The salida folders are not saved in git.
//
//   node plataformas/compilar-todo.mjs                      everything this PC can build
//   node plataformas/compilar-todo.mjs --nube               + Mac, iPad and iPhone from GitHub
//   node plataformas/compilar-todo.mjs android-tablet ipad  only those (ipad implies --nube)
//   node plataformas/compilar-todo.mjs --solo-nube          everything, all from GitHub
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version;

const ALL = ['windows', 'mac', 'android', 'android-tablet', 'ipad', 'iphone'];
const APPLE = ['mac', 'ipad', 'iphone'];
const args = process.argv.slice(2);
const onlyCloud = args.includes('--solo-nube');
let picked = args.filter((a) => !a.startsWith('--'));
for (const p of picked)
  if (!ALL.includes(p)) fail(`No conozco la plataforma "${p}". Son: ${ALL.join(', ')}`);
if (!picked.length) picked = ALL;
const cloud =
  onlyCloud ||
  args.includes('--nube') ||
  picked.some((p) => APPLE.includes(p) && !(p === 'mac' && mac));

const results = [];
const out = (p) => {
  const dir = join(here, p, 'salida');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
};

// ───────────── What this computer builds ─────────────

const local = onlyCloud ? [] : picked.filter((p) => !APPLE.includes(p) || (p === 'mac' && mac));
const remote = picked.filter((p) => !local.includes(p));

for (const p of local) {
  console.log(`\n━━━ ${p} ━━━`);
  try {
    if (p === 'windows' || p === 'mac') desktop(p);
    else if (p === 'android') phoneApk();
    else if (p === 'android-tablet') tabletApk();
    results.push([p, 'listo', join('plataformas', p, 'salida')]);
  } catch (e) {
    results.push([p, 'falló', e.message]);
  }
}

if (remote.length) {
  if (cloud) fromGitHub(remote);
  else for (const p of remote) results.push([p, 'saltado', 'necesita una Mac: usa --nube']);
}

console.log('\n━━━ Resumen ━━━');
for (const [p, state, where] of results) console.log(`${state.padEnd(8)} ${p.padEnd(15)} ${where}`);
process.exit(results.some(([, s]) => s === 'falló') ? 1 : 0);

// ───────────── Builders ─────────────

function desktop(p) {
  run('pnpm', ['build'], repo);
  const target = p === 'windows' ? ['--win', 'nsis', 'zip', '--x64'] : ['--mac', 'dmg', 'zip'];
  run('node', ['apps/desktop/scripts/dist.mjs', ...target, '--publish', 'never'], repo);
  const rel = join(repo, 'apps', 'desktop', 'release');
  const dir = out(p);
  const exts = p === 'windows' ? ['.exe', '.zip'] : ['.dmg', '.zip'];
  let n = 0;
  for (const f of readdirSync(rel)) {
    if (exts.some((e) => f.endsWith(e)) && f.includes(version)) {
      copyFileSync(join(rel, f), join(dir, f));
      n++;
    }
  }
  if (!n)
    throw new Error(`electron-builder no dejó instaladores ${version} en apps/desktop/release`);
}

/** JDK 17 + Android SDK: the installed ones, or the portable copy in %TEMP%\zs-android. */
function androidEnv() {
  const env = { ...process.env };
  const portable = join(tmpdir(), 'zs-android');
  const javac = (h) => existsSync(join(h, 'bin', win ? 'javac.exe' : 'javac'));
  if ((!env.JAVA_HOME || !javac(env.JAVA_HOME)) && existsSync(join(portable, 'jdk'))) {
    const jdk = readdirSync(join(portable, 'jdk')).find((d) => d.startsWith('jdk-'));
    if (jdk) env.JAVA_HOME = join(portable, 'jdk', jdk);
  }
  if (!env.ANDROID_HOME && existsSync(join(portable, 'sdk')))
    env.ANDROID_HOME = join(portable, 'sdk');
  if (!env.GRADLE_USER_HOME && existsSync(join(portable, 'gradle-home')))
    env.GRADLE_USER_HOME = join(portable, 'gradle-home');
  if (win && !/trustStoreType/.test(env.JAVA_TOOL_OPTIONS ?? ''))
    env.JAVA_TOOL_OPTIONS =
      `${env.JAVA_TOOL_OPTIONS ?? ''} -Djavax.net.ssl.trustStoreType=Windows-ROOT`.trim();
  if (!env.ZX_KEYSTORE) {
    const dir = join(homedir(), '.zinarix-android');
    if (existsSync(join(dir, 'zinarix-remote.jks'))) {
      env.ZX_KEYSTORE = join(dir, 'zinarix-remote.jks');
      if (!env.ZX_KEYSTORE_PASSWORD && existsSync(join(dir, 'password.txt')))
        env.ZX_KEYSTORE_PASSWORD = readFileSync(join(dir, 'password.txt'), 'utf8').trim();
    }
  }
  if (!env.JAVA_HOME) throw new Error('No encontré Java 17 (JAVA_HOME).');
  if (!env.ANDROID_HOME) throw new Error('No encontré el SDK de Android (ANDROID_HOME).');
  return env;
}

function phoneApk() {
  run('node', ['apps/desktop/scripts/build-remote-apk.mjs'], repo);
  copyFileSync(
    join(repo, 'apps/desktop/build/remote-app/Zinarix-Remote.apk'),
    join(out('android'), `Zinarix-Remote-${version}.apk`),
  );
}

function tabletApk() {
  const project = join(here, 'android-tablet');
  run('node', ['copiar-web.mjs'], project);
  const env = androidEnv();
  // Signed with the same permanent key as the phone app when it is on this PC; else a debug
  // build (it installs, but a later signed one cannot update it).
  const signed = !!(env.ZX_KEYSTORE && env.ZX_KEYSTORE_PASSWORD);
  const task = signed ? 'assembleRelease' : 'assembleDebug';
  const gradlew = join(project, win ? 'gradlew.bat' : 'gradlew');
  run(gradlew, ['--no-daemon', task, `-PzxVersion=${version}`], project, env);
  const kind = signed ? 'release' : 'debug';
  const apk = join(project, `app/build/outputs/apk/${kind}/app-${kind}.apk`);
  if (!existsSync(apk)) throw new Error(`Gradle no dejó app-${kind}.apk`);
  const name = `Zinarix-Studio-Tablet-${version}${signed ? '' : '-debug'}.apk`;
  copyFileSync(apk, join(out('android-tablet'), name));
  console.log(`${name} (${Math.round(statSync(apk).size / 1024)} KB)`);
}

/** Mac, iPad and iPhone (or anything, with --solo-nube): the GitHub workflow, then download. */
function fromGitHub(list) {
  console.log(`\n━━━ GitHub: ${list.join(', ')} ━━━`);
  const gh = (a, opts = {}) =>
    spawnSync('gh', a, { cwd: repo, encoding: 'utf8', shell: win, ...opts });
  if (gh(['auth', 'status']).status !== 0) {
    for (const p of list) results.push([p, 'falló', 'gh no tiene sesión: corre gh auth login']);
    return;
  }
  const branch =
    gh([
      'repo',
      'view',
      '--json',
      'defaultBranchRef',
      '-q',
      '.defaultBranchRef.name',
    ]).stdout.trim() || 'main';
  const started = new Date().toISOString();
  const r = gh(
    ['workflow', 'run', 'plataformas.yml', '--ref', branch, '-f', `plataformas=${list.join(',')}`],
    { stdio: 'inherit' },
  );
  if (r.status !== 0) {
    for (const p of list) results.push([p, 'falló', 'no se pudo iniciar plataformas.yml']);
    return;
  }
  // The run appears a few seconds later.
  let id = '';
  for (let i = 0; i < 30 && !id; i++) {
    spawnSync(win ? 'timeout' : 'sleep', win ? ['/t', '4', '/nobreak'] : ['4'], {
      shell: win,
      stdio: 'ignore',
    });
    const runs = JSON.parse(
      gh([
        'run',
        'list',
        '--workflow',
        'plataformas.yml',
        '--limit',
        '5',
        '--json',
        'databaseId,createdAt',
      ]).stdout || '[]',
    );
    const mine = runs.find((x) => x.createdAt >= started.slice(0, 19));
    if (mine) id = String(mine.databaseId);
  }
  if (!id) {
    for (const p of list) results.push([p, 'falló', 'no encontré la ejecución en GitHub']);
    return;
  }
  console.log(`Ejecución ${id}: esperando a que termine (unos 20-40 minutos)…`);
  gh(['run', 'watch', id, '--exit-status', '--interval', '30'], { stdio: 'inherit' });
  for (const p of list) {
    const dir = out(p);
    const d = gh(['run', 'download', id, '-n', `zinarix-${p}`, '-D', dir], { stdio: 'inherit' });
    const files = existsSync(dir) ? readdirSync(dir) : [];
    if (d.status === 0 && files.length)
      results.push([p, 'listo', join('plataformas', p, 'salida')]);
    else results.push([p, 'falló', `mira la ejecución ${id} en GitHub → Actions`]);
  }
}

function run(cmd, a, cwd, env = process.env) {
  const r = spawnSync(cmd, a, { cwd, env, stdio: 'inherit', shell: win });
  if (r.status !== 0) throw new Error(`${cmd} ${a.join(' ')} terminó con el código ${r.status}`);
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
