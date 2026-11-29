import { describe, expect, it } from 'vitest';
import {
  buildArgs,
  buildId,
  buildListArgs,
  formatBuild,
  formatChecklist,
  parseEasJson,
  stores,
  storeChecklist,
  submitArgs,
  updateArgs,
} from '../src/main/integrations/stores.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ID = '3f1c2b9e-1a2b-4c3d-8e9f-0123456789ab';
const ctx: IntegrationCtx = { root: '/proj', creds: () => null };

// Captured shape of `eas build:list --json --non-interactive --limit 2`.
const BUILD_LIST = `★ eas-cli 16.0.0 is now available.
[
  {
    "id": "${ID}",
    "status": "FINISHED",
    "platform": "ANDROID",
    "artifacts": { "buildUrl": "https://expo.dev/artifacts/eas/abc.aab" },
    "buildProfile": "production",
    "appVersion": "1.2.0",
    "appBuildVersion": "14",
    "distribution": "STORE",
    "createdAt": "2026-11-20T10:31:00.000Z",
    "gitCommitHash": "0123456789abcdef"
  },
  {
    "id": "aaaaaaaa-1a2b-4c3d-8e9f-0123456789ab",
    "status": "ERRORED",
    "platform": "IOS",
    "artifacts": {},
    "error": { "errorCode": "XCODE_BUILD_ERROR", "message": "The Xcode build failed." },
    "buildProfile": "production",
    "createdAt": "2026-11-19T08:00:00.000Z"
  }
]`;

describe('eas args', () => {
  it('builds list / build / submit / update vectors', () => {
    expect(buildListArgs({ platform: 'android', limit: 5, status: 'errored' })).toEqual([
      'build:list',
      '--json',
      '--non-interactive',
      '--limit',
      '5',
      '--platform',
      'android',
      '--status',
      'errored',
    ]);
    expect(buildArgs({ platform: 'all' })).toEqual([
      'build',
      '--platform',
      'all',
      '--profile',
      'production',
      '--non-interactive',
      '--no-wait',
      '--json',
    ]);
    expect(buildArgs({ platform: 'ios', profile: 'preview', auto_submit: true })).toContain(
      '--auto-submit',
    );
    expect(submitArgs({ platform: 'ios' })).toEqual([
      'submit',
      '--platform',
      'ios',
      '--latest',
      '--profile',
      'production',
      '--non-interactive',
      '--no-wait',
    ]);
    expect(submitArgs({ platform: 'android', build_id: ID.toUpperCase() })).toContain(ID);
    expect(updateArgs({ branch: 'production', message: 'fix login' })).toEqual([
      'update',
      '--branch',
      'production',
      '--message=fix login',
      '--non-interactive',
      '--json',
    ]);
  });

  it('refuses bad values', () => {
    expect(() => buildArgs({ platform: 'web' })).toThrow();
    expect(() => buildArgs({ platform: 'android', profile: '--local' })).toThrow();
    expect(() => submitArgs({ platform: 'all' })).toThrow();
    expect(() => submitArgs({ platform: 'ios', build_id: '--latest' })).toThrow();
    expect(() => buildId('123')).toThrow();
    expect(() => updateArgs({ branch: '-x', message: 'm' })).toThrow();
    expect(() => updateArgs({ branch: 'main', message: '' })).toThrow();
    expect(() => updateArgs({ branch: 'main', message: 'a\nb' })).toThrow();
    expect(() => buildListArgs({ status: 'done' })).toThrow();
  });
});

describe('eas output', () => {
  it('parses build:list JSON after a warning line', () => {
    const builds = parseEasJson(BUILD_LIST) as Record<string, unknown>[];
    expect(builds).toHaveLength(2);
    const a = formatBuild(builds[0]!);
    expect(a).toContain(
      `${ID} · android · finished · perfil production · v1.2.0 (14) · store · creado 2026-11-20 10:31 · commit 01234567`,
    );
    expect(a).toContain('archivo: https://expo.dev/artifacts/eas/abc.aab');
    expect(formatBuild(builds[1]!)).toContain('error: XCODE_BUILD_ERROR The Xcode build failed.');
    expect(() => parseEasJson('not logged in')).toThrow();
  });
});

describe('store_checklist', () => {
  it('reports what is missing in a bare project', () => {
    const items = storeChecklist({
      appJson: { expo: { name: 'Mi App', slug: 'mi-app' } },
      easJson: null,
    });
    const missing = items
      .filter((i) => i.level === 'missing')
      .map((i) => i.text)
      .join('\n');
    expect(missing).toMatch(/android\.package/);
    expect(missing).toMatch(/ios\.bundleIdentifier/);
    expect(missing).toMatch(/versionCode/);
    expect(missing).toMatch(/buildNumber/);
    expect(missing).toMatch(/eas\.json/);
    expect(missing).toMatch(/serviceAccountKeyPath/);
    expect(missing).toMatch(/ascAppId/);
    expect(missing).toMatch(/projectId/);
    expect(formatChecklist(items)).toMatch(/Faltan \d+ cosas/);
  });

  it('passes a complete project', () => {
    const items = storeChecklist({
      appJson: {
        expo: {
          name: 'Mi App',
          slug: 'mi-app',
          version: '1.0.0',
          icon: './icon.png',
          android: { package: 'com.acme.app', adaptiveIcon: { foregroundImage: './a.png' } },
          ios: { bundleIdentifier: 'com.acme.app', config: { usesNonExemptEncryption: false } },
          extra: { eas: { projectId: 'p-1' } },
        },
      },
      easJson: {
        cli: { appVersionSource: 'remote' },
        build: { production: { autoIncrement: true } },
        submit: {
          production: {
            android: { serviceAccountKeyPath: './play.json', track: 'internal' },
            ios: { ascAppId: '1234567890', appleTeamId: 'ABCDE12345' },
          },
        },
      },
      exists: (p) => p === './play.json',
    });
    expect(items.filter((i) => i.level === 'missing')).toEqual([]);
    expect(formatChecklist(items)).toContain('No falta nada obligatorio');
  });

  it('flags APK builds, invalid ids and a missing key file; only warns for app.config', () => {
    const items = storeChecklist({
      appJson: {
        name: 'x',
        slug: 'x',
        version: '1',
        icon: 'i',
        android: { package: '1bad', versionCode: 3 },
        ios: { bundleIdentifier: 'bad id' },
      },
      easJson: {
        build: { production: { android: { buildType: 'apk' } } },
        submit: { production: { android: { serviceAccountKeyPath: 'k.json' } } },
      },
      exists: () => false,
    });
    const t = items.map((i) => `${i.level}:${i.text}`).join('\n');
    expect(t).toMatch(/missing:android\.package no válido/);
    expect(t).toMatch(/missing:ios\.bundleIdentifier no válido/);
    expect(t).toMatch(/missing:.*AAB/);
    expect(t).toMatch(/missing:No existe la clave de Google Play: k\.json/);
    expect(t).toMatch(/warn:android\.versionCode: 3/);

    const dyn = storeChecklist({ appJson: null, appConfig: 'app.config.ts', easJson: null });
    expect(
      dyn
        .filter((i) => /android\.package|bundleIdentifier/.test(i.text))
        .every((i) => i.level === 'warn'),
    ).toBe(true);
  });
});

describe('stores preview', () => {
  it('read-only tools ask nothing; build, submit and update are high', () => {
    expect(stores.preview('eas_whoami', {}, ctx)).toBeNull();
    expect(stores.preview('eas_builds', { limit: 3 }, ctx)).toBeNull();
    expect(stores.preview('eas_build_status', { build_id: 'nope' }, ctx)).toHaveProperty('error');
    const b = stores.preview('eas_build', { platform: 'android' }, ctx) as Record<string, unknown>;
    expect(b.risk).toBe('high');
    expect(b.command).toBe(
      'eas build --platform android --profile production --non-interactive --no-wait --json',
    );
    expect(String(b.warning)).toMatch(/créditos/);
    const s = stores.preview('eas_submit', { platform: 'ios', build_id: ID }, ctx) as Record<
      string,
      unknown
    >;
    expect(s.risk).toBe('high');
    expect(String(s.warning)).toMatch(/TestFlight/);
    const sa = stores.preview('eas_submit', { platform: 'android' }, ctx) as Record<
      string,
      unknown
    >;
    expect(String(sa.warning)).toMatch(/Google Play/);
    expect(String(sa.command)).toContain('--latest');
    expect(
      (
        stores.preview('eas_update', { branch: 'production', message: 'x' }, ctx) as Record<
          string,
          unknown
        >
      ).risk,
    ).toBe('high');
    expect(
      stores.preview('eas_build', { platform: 'android' }, { creds: () => null }),
    ).toHaveProperty('error');
    expect(stores.preview('eas_build', { platform: 'android', profile: '-e' }, ctx)).toHaveProperty(
      'error',
    );
  });

  it('hint and files', () => {
    expect(stores.group.files).toEqual(['eas.json']);
    expect(stores.group.hint!.test('quiero publicar mi app en Google Play')).toBe(true);
    expect(stores.group.hint!.test('sube a TestFlight')).toBe(true);
  });
});
