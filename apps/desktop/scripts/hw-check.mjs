#!/usr/bin/env node
/**
 * Zinarix Studio — prueba con hardware de verdad (subfase 0C.4).
 * Guía: docs/hardware/PRUEBAS-HARDWARE-REAL.md
 *
 * Sin opciones dice qué encuentra conectado. Con opciones corre
 * apps/desktop/test/hardwareReal.test.ts contra esos dispositivos (los mismos servicios
 * y herramientas de la IA que usa la app) y deja un informe en docs/hardware/informes/.
 *
 *   node apps/desktop/scripts/hw-check.mjs                       # qué hay conectado
 *   node apps/desktop/scripts/hw-check.mjs --board COM5 --env uno
 *   node apps/desktop/scripts/hw-check.mjs --android auto [--apk ruta.apk --pkg com.mi.app]
 *   node apps/desktop/scripts/hw-check.mjs --printer http://octopi.local --kind octoprint
 *        (la clave en la variable ZINARIX_HW_PRINTER_KEY, para que no quede en el historial)
 *        [--print]  también imprime un G-code que NO calienta ni mueve, y lo pausa,
 *                   reanuda y cancela
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const win = process.platform === 'win32';

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      o[k] = next;
      i++;
    } else o[k] = true;
  }
  return o;
}
const args = parseArgs(process.argv.slice(2));
if (args.help || args.h) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
  process.exit(0);
}

const quiet = (bin, a) => {
  try {
    return execFileSync(bin, a, { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  } catch {
    return null;
  }
};

function findPio() {
  const own = join(
    homedir(),
    '.platformio',
    'penv',
    win ? 'Scripts' : 'bin',
    win ? 'pio.exe' : 'pio',
  );
  for (const b of [own, 'pio', 'platformio']) if (quiet(b, ['--version'])) return b;
  return null;
}

function findAdb() {
  const exe = win ? 'adb.exe' : 'adb';
  const e = process.env;
  for (const sdk of [
    e.ANDROID_HOME,
    e.ANDROID_SDK_ROOT,
    e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Android', 'Sdk'),
    join(homedir(), 'Library', 'Android', 'sdk'),
    join(homedir(), 'Android', 'Sdk'),
  ].filter(Boolean)) {
    const p = join(sdk, 'platform-tools', exe);
    if (existsSync(p)) return p;
  }
  return quiet('adb', ['version']) ? 'adb' : null;
}

function detect() {
  const pio = findPio();
  const adb = findAdb();
  console.log('Zinarix Studio — qué hay conectado\n');
  console.log(`PlatformIO: ${pio ?? 'no instalado (pip install platformio)'}`);
  if (pio) {
    const out = quiet(pio, ['device', 'list', '--serial', '--json-output']);
    let list = [];
    try {
      list = JSON.parse(out ?? '[]');
    } catch {
      /* nothing */
    }
    if (!list.length) console.log('  (ningún puerto serie)');
    for (const d of list)
      console.log(`  ${d.port}  ${d.description ?? ''}  ${d.hwid ?? ''}`.trimEnd());
  }
  console.log(`\nadb: ${adb ?? 'no encontrado (Android SDK Platform-Tools)'}`);
  if (adb) {
    const out = quiet(adb, ['devices', '-l']) ?? '';
    const rows = out
      .split(/\r?\n/)
      .slice(1)
      .filter((l) => l.trim());
    if (!rows.length) console.log('  (ningún celular ni emulador)');
    for (const r of rows) console.log(`  ${r.trim()}`);
  }
  console.log(
    '\nEjemplos:\n' +
      '  node apps/desktop/scripts/hw-check.mjs --board COM5 --env uno\n' +
      '  node apps/desktop/scripts/hw-check.mjs --android auto\n' +
      '  node apps/desktop/scripts/hw-check.mjs --printer http://octopi.local --kind octoprint\n' +
      'Guía: docs/hardware/PRUEBAS-HARDWARE-REAL.md',
  );
}

const wants = args.board || args.android || args.printer;
if (!wants) {
  detect();
  process.exit(0);
}

// ---------------------------------------------------------------- run the suite

const env = { ...process.env };
const devices = [];
if (args.board) {
  if (args.board === true) {
    console.error('--board necesita el puerto, p. ej. --board COM5 o --board /dev/ttyUSB0');
    process.exit(2);
  }
  env.ZINARIX_HW_BOARD = String(args.board);
  env.ZINARIX_HW_BOARD_ENV = String(args.env && args.env !== true ? args.env : 'uno');
  if (args.monitor && args.monitor !== true) env.ZINARIX_HW_BOARD_MONITOR = String(args.monitor);
  devices.push(`Placa: entorno ${env.ZINARIX_HW_BOARD_ENV} en ${env.ZINARIX_HW_BOARD}`);
}
if (args.android) {
  env.ZINARIX_HW_ANDROID = args.android === true ? 'auto' : String(args.android);
  if (args.apk && args.apk !== true) env.ZINARIX_HW_ANDROID_APK = resolve(String(args.apk));
  if (args.pkg && args.pkg !== true) env.ZINARIX_HW_ANDROID_PKG = String(args.pkg);
  const adb = findAdb();
  const model =
    adb && env.ZINARIX_HW_ANDROID !== 'auto'
      ? quiet(adb, ['-s', env.ZINARIX_HW_ANDROID, 'shell', 'getprop', 'ro.product.model'])
      : null;
  devices.push(
    `Android: ${env.ZINARIX_HW_ANDROID}${model ? ` (${model.trim()})` : ''}${env.ZINARIX_HW_ANDROID_APK ? `, apk ${env.ZINARIX_HW_ANDROID_APK}` : ''}`,
  );
}
if (args.printer) {
  if (args.printer === true) {
    console.error('--printer necesita la dirección, p. ej. --printer http://octopi.local');
    process.exit(2);
  }
  env.ZINARIX_HW_PRINTER = String(args.printer);
  env.ZINARIX_HW_PRINTER_KIND =
    args.kind === 'moonraker' || args.kind === 'klipper' ? 'moonraker' : 'octoprint';
  if (args.key && args.key !== true) env.ZINARIX_HW_PRINTER_KEY = String(args.key);
  if (args.print) env.ZINARIX_HW_PRINTER_RUN = '1';
  devices.push(
    `Impresora: ${env.ZINARIX_HW_PRINTER_KIND} en ${env.ZINARIX_HW_PRINTER}${env.ZINARIX_HW_PRINTER_KEY ? ' (con clave)' : ''}${args.print ? ', con impresión de prueba' : ''}`,
  );
}

const vitest = join(repo, 'node_modules', 'vitest', 'vitest.mjs');
if (!existsSync(vitest)) {
  console.error('Falta instalar las dependencias: pnpm install (en la raíz del repo).');
  process.exit(2);
}
const json = join(tmpdir(), `zx-hw-${Date.now()}.json`);
console.log(`Probando:\n  ${devices.join('\n  ')}\n`);
const run = spawnSync(
  process.execPath,
  [
    vitest,
    'run',
    'apps/desktop/test/hardwareReal.test.ts',
    '--reporter=verbose',
    '--reporter=json',
    `--outputFile.json=${json}`,
  ],
  { cwd: repo, env, stdio: 'inherit' },
);

// ---------------------------------------------------------------- report

let results = [];
try {
  const r = JSON.parse(readFileSync(json, 'utf8'));
  for (const f of r.testResults ?? []) results.push(...(f.assertionResults ?? []));
  rmSync(json, { force: true });
} catch {
  console.error('\nNo se pudo leer el resultado de las pruebas.');
}
const icon = (s) => (s === 'passed' ? '✅' : s === 'failed' ? '❌' : '—');
const groups = new Map();
for (const t of results) {
  const g = t.ancestorTitles?.[0] ?? '';
  if (g === 'sketch de prueba') continue;
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(t);
}
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const secret = env.ZINARIX_HW_PRINTER_KEY;
const clean = (s) => (secret ? s.split(secret).join('***') : s);
const lines = [
  `# Prueba con hardware real — ${stamp}`,
  '',
  `- Sistema: ${platform()} ${release()}`,
  ...devices.map((d) => `- ${d}`),
  '',
];
for (const [g, list] of groups) {
  if (list.every((t) => t.status !== 'passed' && t.status !== 'failed')) continue;
  lines.push(`## ${g}`, '');
  for (const t of list) {
    lines.push(`- ${icon(t.status)} ${t.title}`);
    if (t.status === 'failed' && t.failureMessages?.length)
      lines.push(`  - ${clean(String(t.failureMessages[0]).split('\n')[0]).slice(0, 300)}`);
  }
  lines.push('');
}
// Counted over the lines the report lists (the sketch group and all-skipped groups are left
// out above): the total must match what a person reads.
const listed = [...groups.values()]
  .filter((list) => list.some((t) => t.status === 'passed' || t.status === 'failed'))
  .flat();
const passed = listed.filter((t) => t.status === 'passed').length;
const failed = listed.filter((t) => t.status === 'failed').length;
const skipped = listed.length - passed - failed;
lines.push(
  `Resultado: ${passed} bien, ${failed} mal${skipped ? `, ${skipped} sin probar` : ''}.`,
  '',
);
const dir = join(repo, 'docs', 'hardware', 'informes');
mkdirSync(dir, { recursive: true });
const file = join(dir, `${stamp}.md`);
writeFileSync(file, clean(lines.join('\n')));
console.log(`\nInforme: ${file}`);
process.exit(run.status ?? 1);
