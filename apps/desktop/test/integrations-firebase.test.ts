import { describe, expect, it } from 'vitest';
import {
  defaultProject,
  deployArgs,
  deployTargets,
  firebase,
  firebaseInfo,
  parseFirebaseJson,
  projectArgs,
} from '../src/main/integrations/firebase.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ROOT = '/proj';
const files: Record<string, Record<string, unknown>> = {
  '.firebaserc': {
    projects: { default: 'my-app-123', prod: 'my-app-prod' },
    targets: { 'my-app-123': { hosting: { web: ['my-site'] } } },
  },
  'firebase.json': {
    hosting: [
      {
        target: 'web',
        public: 'dist',
        rewrites: [{ source: '**', destination: '/index.html' }],
        predeploy: ['npm run build'],
      },
    ],
    functions: { source: 'functions', runtime: 'nodejs20' },
    firestore: { rules: 'firestore.rules', indexes: 'firestore.indexes.json' },
    storage: { rules: 'storage.rules' },
    emulators: { auth: { port: 9099 }, firestore: { port: 8080 }, ui: { enabled: true } },
  },
};
const read = (p: string) => {
  const name = p.replace(/\\/g, '/').split('/').pop()!;
  return files[name] ?? null;
};
const ctx: IntegrationCtx = { root: ROOT, creds: () => null };

describe('firebase args', () => {
  it('validates deploy targets', () => {
    expect(deployTargets(['hosting', 'functions:api', 'firestore:rules', 'hosting'])).toEqual([
      'hosting',
      'functions:api',
      'firestore:rules',
    ]);
    expect(() => deployTargets(['--token=x'])).toThrow();
    expect(() => deployTargets(['hosting,functions'])).toThrow();
    expect(() => deployTargets(['everything'])).toThrow();
    expect(() => deployTargets([])).toThrow();
  });

  it('uses the given project or the .firebaserc default, refusing option-like ids', () => {
    expect(projectArgs({ project: 'prod' }, ROOT, read)).toEqual(['--project', 'prod']);
    expect(projectArgs({}, ROOT, read)).toEqual(['--project', 'my-app-123']);
    expect(projectArgs({}, ROOT, () => null)).toEqual([]);
    expect(defaultProject(undefined, read)).toBeNull();
    expect(() => projectArgs({ project: '-p' }, ROOT, read)).toThrow();
    expect(() => projectArgs({ project: 'a b' }, ROOT, read)).toThrow();
  });

  it('builds the deploy vector', () => {
    expect(deployArgs({ only: ['hosting'], message: 'v2' }, ROOT, read)).toEqual([
      'deploy',
      '--only',
      'hosting',
      '--project',
      'my-app-123',
      '--message=v2',
      '--non-interactive',
      '--json',
    ]);
    expect(deployArgs({ only: 'hosting, storage' }, ROOT, read).slice(0, 3)).toEqual([
      'deploy',
      '--only',
      'hosting,storage',
    ]);
    expect(() => deployArgs({ only: ['hosting'] }, ROOT, () => null)).toThrow(/project/);
    expect(() => deployArgs({ only: ['hosting'], message: 'a\nb' }, ROOT, read)).toThrow();
  });
});

describe('firebase output', () => {
  it('parses --json success and error', () => {
    expect(parseFirebaseJson('{"status":"success","result":[{"projectId":"a"}]}')).toEqual({
      ok: true,
      result: [{ projectId: 'a' }],
    });
    expect(
      parseFirebaseJson('i  some log\n{"status":"error","error":"Failed to authenticate"}'),
    ).toEqual({
      ok: false,
      error: 'Failed to authenticate',
    });
    expect(parseFirebaseJson('').ok).toBe(false);
  });

  it('summarizes firebase.json and .firebaserc', () => {
    const t = firebaseInfo(ROOT, read);
    expect(t).toContain('default → my-app-123');
    expect(t).toContain('prod → my-app-prod');
    expect(t).toContain('web=my-site');
    expect(t).toMatch(
      /Hosting \(target web\): carpeta dist · 1 rewrites · predeploy: npm run build/,
    );
    expect(t).toContain('Functions: fuente functions · runtime nodejs20');
    expect(t).toContain('reglas firestore.rules · índices firestore.indexes.json');
    expect(t).toContain('Storage: reglas storage.rules');
    expect(t).toContain('auth:9099, firestore:8080, ui');
    expect(firebaseInfo(ROOT, () => null)).toMatch(/firebase init/);
  });
});

describe('firebase preview', () => {
  it('read-only tools ask nothing; deploy is high with the command', () => {
    expect(firebase.readOnly).toEqual([
      'firebase_projects',
      'firebase_apps',
      'firebase_info',
      'firebase_functions_log',
    ]);
    expect(firebase.preview('firebase_info', {}, ctx)).toBeNull();
    expect(firebase.preview('firebase_apps', { project: '-x' }, ctx)).toHaveProperty('error');
    expect(
      firebase.preview('firebase_functions_log', { project: 'ok-proj', function: '--x' }, ctx),
    ).toHaveProperty('error');
    const p = firebase.preview(
      'firebase_deploy',
      { only: ['functions:api'], project: 'my-app-123' },
      ctx,
    ) as Record<string, unknown>;
    expect(p.risk).toBe('high');
    expect(p.allowKey).toBeUndefined();
    expect(p.command).toBe(
      'firebase deploy --only functions:api --project my-app-123 --non-interactive --json',
    );
    expect(
      firebase.preview('firebase_deploy', { only: ['bad target'], project: 'x1' }, ctx),
    ).toHaveProperty('error');
    expect(
      firebase.preview(
        'firebase_deploy',
        { only: ['hosting'], project: 'x1' },
        { creds: () => null },
      ),
    ).toHaveProperty('error');
  });

  it('every tool has a description and the group matches its hint', () => {
    for (const t of firebase.tools) expect(t.description.length).toBeGreaterThan(20);
    expect(firebase.group.hint!.test('sube las reglas de Firestore')).toBe(true);
  });
});
