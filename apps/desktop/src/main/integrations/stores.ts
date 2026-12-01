import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bool,
  fail,
  inProject,
  num,
  ok,
  runCli,
  str,
  tail,
  type IntegrationCtx,
  type IntegrationModule,
} from './types.js';

/**
 * Publishing phone apps: Expo EAS (cloud builds, Google Play / TestFlight submissions, OTA
 * updates) through eas-cli, plus a checklist of what app.json / eas.json still lack for the
 * stores. Builds and submissions start with --no-wait and are followed with eas_build_status.
 * Native projects (no Expo) publish with fastlane through run_command.
 */

export const EAS_INSTALL =
  'EAS CLI no está instalado. Pide al usuario que lo instale con `npm i -g eas-cli` y que inicie sesión con `eas login` (en una terminal). Luego vuelve a intentarlo.';

const LOGIN_HINT =
  ' (EAS no tiene sesión: pide al usuario que ejecute `eas login` en una terminal.)';

const PLATFORMS = ['android', 'ios', 'all'] as const;
const SUBMIT_PLATFORMS = ['android', 'ios'] as const;
const STATUSES = [
  'new',
  'in-queue',
  'in-progress',
  'pending-cancel',
  'errored',
  'finished',
  'canceled',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function oneOf<T extends string>(v: string, list: readonly T[], what: string, def?: T): T {
  if (!v && def) return def;
  if (!(list as readonly string[]).includes(v)) throw new Error(`${what}: ${list.join(', ')}.`);
  return v as T;
}

export function profileName(v: string): string {
  if (!/^[A-Za-z0-9][\w.-]{0,63}$/.test(v))
    throw new Error(`Perfil de eas.json no válido: ${v || '(vacío)'}`);
  return v;
}

export function buildId(v: string): string {
  if (!UUID.test(v))
    throw new Error(`Id de build de EAS no válido (es un UUID): ${v || '(vacío)'}`);
  return v.toLowerCase();
}

function branchName(v: string): string {
  if (!/^[A-Za-z0-9][\w./-]{0,99}$/.test(v))
    throw new Error(`Rama de EAS Update no válida: ${v || '(vacío)'}`);
  return v;
}

function line(v: string, what: string, max = 300): string {
  if (/[\0\r\n]/.test(v)) throw new Error(`${what}: sin saltos de línea.`);
  return v.slice(0, max);
}

// ---------------------------------------------------------------------------------------
// Argument vectors (pure, tested)

export function buildListArgs(a: Record<string, unknown>): string[] {
  const platform = str(a, 'platform');
  const status = str(a, 'status');
  const profile = str(a, 'profile');
  return [
    'build:list',
    '--json',
    '--non-interactive',
    '--limit',
    String(num(a, 'limit', 10, 1, 50)),
    ...(platform ? ['--platform', oneOf(platform, PLATFORMS, 'platform')] : []),
    ...(status ? ['--status', oneOf(status, STATUSES, 'status')] : []),
    ...(profile ? ['--build-profile', profileName(profile)] : []),
  ];
}

export function buildArgs(a: Record<string, unknown>): string[] {
  const platform = oneOf(str(a, 'platform'), PLATFORMS, 'platform');
  const profile = profileName(str(a, 'profile') || 'production');
  const msg = line(str(a, 'message'), 'message');
  return [
    'build',
    '--platform',
    platform,
    '--profile',
    profile,
    ...(bool(a, 'auto_submit') ? ['--auto-submit'] : []),
    ...(msg ? [`--message=${msg}`] : []),
    '--non-interactive',
    '--no-wait',
    '--json',
  ];
}

export function submitArgs(a: Record<string, unknown>): string[] {
  const platform = oneOf(str(a, 'platform'), SUBMIT_PLATFORMS, 'platform');
  const id = str(a, 'build_id');
  const profile = profileName(str(a, 'profile') || 'production');
  return [
    'submit',
    '--platform',
    platform,
    ...(id ? ['--id', buildId(id)] : ['--latest']),
    '--profile',
    profile,
    '--non-interactive',
    '--no-wait',
  ];
}

export function updateArgs(a: Record<string, unknown>): string[] {
  const branch = branchName(str(a, 'branch'));
  const msg = line(str(a, 'message'), 'message');
  if (!msg) throw new Error('Falta "message" (qué cambia en esta actualización).');
  const platform = str(a, 'platform');
  return [
    'update',
    '--branch',
    branch,
    `--message=${msg}`,
    ...(platform ? ['--platform', oneOf(platform, PLATFORMS, 'platform')] : []),
    '--non-interactive',
    '--json',
  ];
}

// ---------------------------------------------------------------------------------------
// Output parsing

/** eas prints JSON on stdout (logs go to stderr); a leading warning line is skipped. */
export function parseEasJson(out: string): unknown {
  const i = out.search(/[[{]/);
  if (i < 0) throw new Error(out.trim() || '(EAS no devolvió nada)');
  return JSON.parse(out.slice(i));
}

const s = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

export function formatBuild(b: Record<string, unknown>): string {
  const art = (b.artifacts ?? {}) as Record<string, unknown>;
  const err = (b.error ?? null) as Record<string, unknown> | null;
  const parts = [
    s(b.id),
    `${s(b.platform).toLowerCase()} · ${s(b.status).toLowerCase()}`,
    b.buildProfile ? `perfil ${s(b.buildProfile)}` : '',
    b.appVersion
      ? `v${s(b.appVersion)}${b.appBuildVersion ? ` (${s(b.appBuildVersion)})` : ''}`
      : '',
    b.distribution ? s(b.distribution).toLowerCase() : '',
    b.createdAt ? `creado ${s(b.createdAt).slice(0, 16).replace('T', ' ')}` : '',
    b.gitCommitHash ? `commit ${s(b.gitCommitHash).slice(0, 8)}` : '',
  ].filter(Boolean);
  const out = [parts.join(' · ')];
  const url = art.buildUrl || art.applicationArchiveUrl;
  if (url) out.push(`    archivo: ${s(url)}`);
  if (err) out.push(`    error: ${s(err.errorCode)} ${s(err.message)}`.trimEnd());
  if (b.id) out.push(`    https://expo.dev/builds/${s(b.id)}`);
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------
// Store checklist (pure, tested)

export interface StoreCheck {
  platform: 'android' | 'ios' | 'general';
  level: 'ok' | 'missing' | 'warn';
  text: string;
}

export interface StoreFiles {
  /** app.json parsed (null when absent or invalid). */
  appJson: Record<string, unknown> | null;
  /** app.config.js / .ts exists (dynamic: not evaluated). */
  appConfig?: string;
  easJson: Record<string, unknown> | null;
  /** Whether a project-relative file exists (service account key). */
  exists?: (rel: string) => boolean;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function storeChecklist(f: StoreFiles, profile = 'production'): StoreCheck[] {
  const out: StoreCheck[] = [];
  const add = (platform: StoreCheck['platform'], level: StoreCheck['level'], text: string) =>
    out.push({ platform, level, text });
  const app = f.appJson ? obj(f.appJson.expo ?? f.appJson) : {};
  const dynamic = !!f.appConfig;
  // When app.config.* computes the values they cannot be checked here: only warn.
  const miss = dynamic ? 'warn' : 'missing';
  const note = dynamic ? ` (o lo calcula ${f.appConfig}: revísalo)` : '';
  if (!f.appJson && !dynamic)
    add('general', 'missing', 'No hay app.json ni app.config.js/ts: ¿es un proyecto de Expo?');
  else if (dynamic)
    add(
      'general',
      'warn',
      `${f.appConfig} es dinámico: no se ejecuta; revisa a mano lo marcado con "!".`,
    );

  for (const [k, label] of [
    ['name', 'nombre de la app (name)'],
    ['slug', 'slug'],
    ['version', 'versión visible (version, p. ej. 1.0.0)'],
    ['icon', 'icono (icon, 1024×1024)'],
  ] as const)
    if (app[k]) add('general', 'ok', `${label}: ${s(app[k])}`);
    else add('general', miss, `Falta ${label}${note}.`);
  const projectId = obj(obj(app.extra).eas).projectId;
  if (projectId) add('general', 'ok', `Proyecto EAS: ${s(projectId)}`);
  else
    add(
      'general',
      miss,
      `Falta extra.eas.projectId${note}: ejecuta \`eas init\` (run_command) para enlazar el proyecto.`,
    );

  const eas = f.easJson;
  const cli = obj(eas?.cli);
  const remoteVersions = cli.appVersionSource === 'remote';
  const buildP = obj(obj(eas?.build)[profile]);
  const submitP = obj(obj(eas?.submit)[profile]);
  if (!eas)
    add('general', 'missing', 'Falta eas.json: ejecuta `eas build:configure` (run_command).');
  else if (!Object.keys(buildP).length)
    add('general', 'missing', `eas.json no tiene el perfil de build "${profile}".`);
  else add('general', 'ok', `Perfil de build "${profile}" en eas.json.`);
  const autoInc =
    buildP.autoIncrement === true ||
    buildP.autoIncrement === 'version' ||
    buildP.autoIncrement === 'buildNumber' ||
    buildP.autoIncrement === 'versionCode';

  // Android / Google Play
  const android = obj(app.android);
  const pkg = s(android.package);
  if (!pkg) add('android', miss, `Falta android.package (p. ej. com.empresa.app)${note}.`);
  else if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(pkg))
    add('android', 'missing', `android.package no válido: ${pkg}`);
  else add('android', 'ok', `android.package: ${pkg}`);
  if (remoteVersions)
    add('android', 'ok', 'versionCode lo lleva EAS (cli.appVersionSource "remote").');
  else if (typeof android.versionCode === 'number')
    add(
      'android',
      autoInc ? 'ok' : 'warn',
      `android.versionCode: ${android.versionCode}${autoInc ? ' (autoIncrement)' : ' — súbelo en cada envío (o usa autoIncrement)'}`,
    );
  else if (autoInc) add('android', 'ok', 'versionCode con autoIncrement.');
  else
    add(
      'android',
      miss,
      `Falta android.versionCode (o autoIncrement / appVersionSource "remote" en eas.json)${note}.`,
    );
  if (!android.adaptiveIcon)
    add('android', 'warn', 'Sin android.adaptiveIcon: Android usará el icono normal recortado.');
  const androidBuild = obj(buildP.android);
  if (androidBuild.buildType === 'apk')
    add(
      'android',
      'missing',
      `El perfil "${profile}" construye APK: Google Play pide AAB (quita android.buildType "apk").`,
    );
  const subA = obj(submitP.android);
  const key = s(subA.serviceAccountKeyPath);
  if (!key)
    add(
      'android',
      'missing',
      `Falta submit.${profile}.android.serviceAccountKeyPath en eas.json (clave JSON de la cuenta de servicio de Google Play, fuera de git).`,
    );
  else if (f.exists && !f.exists(key))
    add('android', 'missing', `No existe la clave de Google Play: ${key}`);
  else
    add(
      'android',
      'ok',
      `Clave de Google Play: ${key}${subA.track ? ` · pista ${s(subA.track)}` : ' · pista internal (por defecto)'}`,
    );
  add(
    'android',
    'warn',
    'La primera versión de una app nueva se sube a mano en Play Console; después ya funciona eas submit.',
  );

  // iOS / TestFlight
  const ios = obj(app.ios);
  const bundle = s(ios.bundleIdentifier);
  if (!bundle) add('ios', miss, `Falta ios.bundleIdentifier (p. ej. com.empresa.app)${note}.`);
  else if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundle))
    add('ios', 'missing', `ios.bundleIdentifier no válido: ${bundle}`);
  else add('ios', 'ok', `ios.bundleIdentifier: ${bundle}`);
  if (remoteVersions) add('ios', 'ok', 'buildNumber lo lleva EAS (cli.appVersionSource "remote").');
  else if (ios.buildNumber)
    add(
      'ios',
      autoInc ? 'ok' : 'warn',
      `ios.buildNumber: ${s(ios.buildNumber)}${autoInc ? ' (autoIncrement)' : ' — súbelo en cada envío (o usa autoIncrement)'}`,
    );
  else if (autoInc) add('ios', 'ok', 'buildNumber con autoIncrement.');
  else
    add(
      'ios',
      miss,
      `Falta ios.buildNumber (o autoIncrement / appVersionSource "remote" en eas.json)${note}.`,
    );
  const subI = obj(submitP.ios);
  if (subI.ascAppId) add('ios', 'ok', `App Store Connect: ascAppId ${s(subI.ascAppId)}`);
  else
    add(
      'ios',
      'missing',
      `Falta submit.${profile}.ios.ascAppId en eas.json (id numérico de la app en App Store Connect); sin él eas submit no funciona sin preguntar.`,
    );
  if (!subI.appleTeamId && !obj(ios).appleTeamId)
    add(
      'ios',
      'warn',
      'Sin appleTeamId: si la cuenta de Apple tiene varios equipos, EAS preguntará.',
    );
  const enc =
    obj(ios.config).usesNonExemptEncryption ?? obj(ios.infoPlist).ITSAppUsesNonExemptEncryption;
  if (enc === undefined)
    add(
      'ios',
      'warn',
      'Sin ios.config.usesNonExemptEncryption: TestFlight preguntará por el cifrado en cada build (false si solo usas HTTPS).',
    );
  add(
    'ios',
    'warn',
    'Hace falta una cuenta de Apple Developer de pago y la app creada en App Store Connect.',
  );
  return out;
}

export function formatChecklist(items: StoreCheck[]): string {
  const mark = { ok: '✓', missing: '✗', warn: '!' };
  const title = {
    general: 'General',
    android: 'Google Play (Android)',
    ios: 'TestFlight / App Store (iOS)',
  };
  const out: string[] = [];
  for (const p of ['general', 'android', 'ios'] as const) {
    const xs = items.filter((i) => i.platform === p);
    if (!xs.length) continue;
    out.push(`${title[p]}:`);
    for (const i of xs) out.push(`  ${mark[i.level]} ${i.text}`);
  }
  const missing = items.filter((i) => i.level === 'missing').length;
  out.push(
    missing
      ? `\nFaltan ${missing} cosas (✗) antes de publicar.`
      : '\nNo falta nada obligatorio (revisa los "!").',
  );
  return out.join('\n');
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function readStoreFiles(root: string): StoreFiles {
  const appConfig = ['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'].find(
    (n) => existsSync(join(root, n)),
  );
  return {
    appJson: readJson(join(root, 'app.json')),
    appConfig,
    easJson: readJson(join(root, 'eas.json')),
    exists: (rel) => {
      try {
        return existsSync(inProject(root, rel));
      } catch {
        return false;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------

function authHint(text: string): string {
  return /eas login|not logged in|log in|EXPO_TOKEN|unauthori[sz]ed/i.test(text) ? LOGIN_HINT : '';
}

async function eas(args: string[], ctx: IntegrationCtx, timeout = 120_000) {
  return runCli('eas', args, {
    cwd: ctx.root,
    timeout,
    signal: ctx.signal,
    installHint: EAS_INSTALL,
    env: { EXPO_NO_TELEMETRY: '1' },
  });
}

function easFail(r: { out: string; err: string }): string {
  const text = tail(`${r.err}\n${r.out}`.trim());
  return (text || 'EAS falló sin mensaje.') + authHint(text);
}

const PROJECT_TOOLS = new Set([
  'eas_builds',
  'eas_build',
  'eas_submit',
  'eas_update',
  'store_checklist',
]);

export const stores: IntegrationModule = {
  group: {
    id: 'stores',
    summary: 'Publish phone apps: Expo EAS builds, Google Play and TestFlight submissions',
    prompt:
      '- eas_whoami, store_checklist, eas_builds, eas_build, eas_build_status, eas_submit, eas_update: publishing Expo / React Native apps with EAS (cloud builds, also iPhone builds from Windows). Start with store_checklist and fix what it marks ✗ in app.json / eas.json (ask the user for ids you cannot know: ascAppId, the Google Play key file). eas_build and eas_submit return at once (--no-wait): follow them with eas_build_status / eas_builds, and submit only a finished build. Builds use the account\'s build credits and submissions upload to Google Play / TestFlight: the user approves each one. eas_update publishes an over-the-air JS update. If eas is missing or signed out, tell the user to run `npm i -g eas-cli` and `eas login`. Native projects without Expo (Gradle / Xcode) publish with fastlane via run_command (`fastlane supply`, `fastlane pilot`); local Android builds are in mobile_info what="projects".',
    hint: /\b(eas|expo|testflight|play store|google play|app store|publicar (la|mi) app)\b/i,
    files: ['eas.json'],
  },
  tools: [
    {
      name: 'eas_whoami',
      description: 'Which Expo account eas-cli is signed in with (and whether it is).',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'store_checklist',
      description:
        'Check app.json / app.config and eas.json of the open project for what Google Play and TestFlight need: android.package, ios.bundleIdentifier, version / versionCode / buildNumber (or autoIncrement), EAS project id, build profile, submit profile (serviceAccountKeyPath, ascAppId), icons, export compliance. No CLI needed.',
      parameters: {
        type: 'object',
        properties: {
          profile: { type: 'string', description: 'eas.json profile (default production)' },
        },
      },
    },
    {
      name: 'eas_builds',
      description:
        'Recent EAS builds of the project: id, platform, status, profile, version, date, artifact URL, error.',
      parameters: {
        type: 'object',
        properties: {
          platform: { type: 'string', enum: ['android', 'ios', 'all'] },
          status: { type: 'string', enum: [...STATUSES] },
          profile: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 10' },
        },
      },
    },
    {
      name: 'eas_build',
      description:
        "Start an EAS cloud build (eas build --no-wait): returns the build ids at once; follow with eas_build_status. Uses the account's build credits / queue. The user approves it.",
      parameters: {
        type: 'object',
        properties: {
          platform: { type: 'string', enum: ['android', 'ios', 'all'] },
          profile: { type: 'string', description: 'eas.json build profile (default production)' },
          auto_submit: {
            type: 'boolean',
            description: 'Submit to the store when the build finishes',
          },
          message: { type: 'string', description: 'Short note shown on the build' },
        },
        required: ['platform'],
      },
    },
    {
      name: 'eas_build_status',
      description:
        'One EAS build in detail: status, version, artifact URL, error message and logs link.',
      parameters: {
        type: 'object',
        properties: { build_id: { type: 'string', description: 'Build id (UUID)' } },
        required: ['build_id'],
      },
    },
    {
      name: 'eas_submit',
      description:
        'Upload a finished EAS build to Google Play (android) or TestFlight / App Store Connect (ios) with the eas.json submit profile: the latest build or one build id. Returns at once (--no-wait). The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          platform: { type: 'string', enum: ['android', 'ios'] },
          build_id: { type: 'string', description: 'Build id (default: the latest build)' },
          profile: { type: 'string', description: 'eas.json submit profile (default production)' },
        },
        required: ['platform'],
      },
    },
    {
      name: 'eas_update',
      description:
        'Publish an over-the-air update (eas update): the JavaScript and assets reach installed apps on that branch / channel without a store review. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          branch: { type: 'string', description: 'Update branch, e.g. production' },
          message: { type: 'string' },
          platform: { type: 'string', enum: ['android', 'ios', 'all'] },
        },
        required: ['branch', 'message'],
      },
    },
  ],
  readOnly: ['eas_whoami', 'store_checklist', 'eas_builds', 'eas_build_status'],
  preview(name, a, ctx) {
    try {
      if (PROJECT_TOOLS.has(name) && !ctx.root)
        return { error: 'Abre la carpeta del proyecto de Expo primero.' };
      switch (name) {
        case 'eas_builds':
          buildListArgs(a);
          return null;
        case 'eas_build_status':
          buildId(str(a, 'build_id'));
          return null;
        case 'store_checklist':
          if (str(a, 'profile')) profileName(str(a, 'profile'));
          return null;
        case 'eas_build': {
          const args = buildArgs(a);
          const platform = args[2]!;
          const profile = args[4]!;
          const where = { android: 'Android', ios: 'iOS', all: 'Android e iOS' }[platform];
          return {
            risk: 'high',
            warning: `La IA iniciará una build en la nube de EAS (${where}, perfil ${profile}): gasta créditos de build de la cuenta de Expo y ocupa la cola${args.includes('--auto-submit') ? '; al terminar se enviará sola a la tienda' : ''}. Sube el código del proyecto a los servidores de Expo.`,
            action: `EAS · build ${platform} (${profile})`,
            command: `eas ${args.join(' ')}`,
          };
        }
        case 'eas_submit': {
          const args = submitArgs(a);
          const platform = args[2]!;
          const store = platform === 'android' ? 'Google Play' : 'TestFlight (App Store Connect)';
          const which = args.includes('--latest')
            ? 'la última build'
            : `la build ${args[args.indexOf('--id') + 1]}`;
          return {
            risk: 'high',
            warning: `La IA subirá ${which} a ${store}. Queda en la tienda con ese número de versión (no se puede volver a usar).`,
            action: `EAS · enviar ${platform} a ${store}`,
            command: `eas ${args.join(' ')}`,
          };
        }
        case 'eas_update': {
          const args = updateArgs(a);
          return {
            risk: 'high',
            warning: `La IA publicará una actualización en el aire en la rama ${args[2]}: las apps instaladas que usan ese canal la descargarán al abrirse, sin revisión de la tienda.`,
            action: `EAS · update → ${args[2]}`,
            command: `eas ${args.join(' ')}`,
          };
        }
      }
      return null;
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      if (PROJECT_TOOLS.has(name) && !ctx.root)
        return fail('Abre la carpeta del proyecto de Expo primero.');
      switch (name) {
        case 'store_checklist': {
          const profile = profileName(str(a, 'profile') || 'production');
          const items = storeChecklist(readStoreFiles(ctx.root!), profile);
          const missing = items.filter((i) => i.level === 'missing').length;
          return ok(formatChecklist(items), missing ? `faltan ${missing}` : 'listo');
        }
        case 'eas_whoami': {
          const r = await eas(['whoami'], ctx, 60_000);
          const text = (r.out || r.err).trim();
          if (r.code !== 0 || /not logged in/i.test(text))
            return ok(`Sin sesión en EAS.${LOGIN_HINT}`, 'sin sesión');
          return ok(`Sesión de EAS: ${text.split(/\r?\n/)[0]}`, text.split(/\r?\n/)[0] ?? 'ok');
        }
        case 'eas_builds': {
          const r = await eas(buildListArgs(a), ctx);
          if (r.code !== 0) return fail(easFail(r));
          const builds = parseEasJson(r.out) as Record<string, unknown>[];
          if (!Array.isArray(builds) || !builds.length)
            return ok('(no hay builds con ese filtro)', '0 builds');
          return ok(builds.map(formatBuild).join('\n'), `${builds.length} builds`);
        }
        case 'eas_build_status': {
          const id = buildId(str(a, 'build_id'));
          const r = await eas(['build:view', id, '--json'], ctx);
          if (r.code !== 0) return fail(easFail(r));
          const b = parseEasJson(r.out) as Record<string, unknown>;
          return ok(formatBuild(b), `${s(b.platform).toLowerCase()} ${s(b.status).toLowerCase()}`);
        }
        case 'eas_build': {
          const r = await eas(buildArgs(a), ctx, 30 * 60_000);
          if (r.code !== 0) return fail(easFail(r));
          const res = parseEasJson(r.out);
          const builds = (Array.isArray(res) ? res : [res]) as Record<string, unknown>[];
          return ok(
            `Build en cola (sigue con eas_build_status):\n${builds.map(formatBuild).join('\n')}`,
            `${builds.length} build${builds.length === 1 ? '' : 's'} en cola`,
          );
        }
        case 'eas_submit': {
          const r = await eas(submitArgs(a), ctx, 15 * 60_000);
          const text = tail(`${r.out}\n${r.err}`.trim(), 30);
          if (r.code !== 0) return fail(easFail(r));
          return ok(`Envío iniciado:\n${text}`, 'envío iniciado');
        }
        case 'eas_update': {
          const r = await eas(updateArgs(a), ctx, 20 * 60_000);
          if (r.code !== 0) return fail(easFail(r));
          let summary = tail(r.out, 20);
          try {
            const res = parseEasJson(r.out);
            const ups = (Array.isArray(res) ? res : [res]) as Record<string, unknown>[];
            summary = ups
              .map(
                (u) =>
                  `${s(u.platform)} · grupo ${s(u.group)} · ${s(u.runtimeVersion)}${u.id ? ` · id ${s(u.id)}` : ''}`,
              )
              .join('\n');
          } catch {
            /* plain text output */
          }
          return ok(`Actualización publicada:\n${summary}`, 'update publicado');
        }
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
};
