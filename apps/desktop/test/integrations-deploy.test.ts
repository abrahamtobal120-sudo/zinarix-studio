import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deploy,
  deployPlan,
  dnsLine,
  dnsRecordBody,
  envKey,
  netlifyDeployLine,
  pagesDeploymentLine,
  resetAccountCache,
  safeId,
} from '../src/main/integrations/deploy.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ctx = (
  creds: Record<string, Record<string, string>> = {},
  root?: string,
): IntegrationCtx => ({
  root,
  creds: (id) => creds[id] ?? null,
});
const cfCtx = (root?: string) => ctx({ cloudflare: { token: 'cf-token-123' } }, root);
const nlCtx = () => ctx({ netlify: { token: 'nl-token-123' } });

afterEach(() => {
  vi.unstubAllGlobals();
  resetAccountCache();
});

describe('dnsRecordBody', () => {
  it('builds a valid record', () => {
    expect(
      dnsRecordBody({ type: 'a', name: 'www.x.com', content: '1.2.3.4', proxied: true }),
    ).toEqual({
      type: 'A',
      name: 'www.x.com',
      content: '1.2.3.4',
      ttl: 1,
      proxied: true,
    });
    expect(dnsRecordBody({ type: 'MX', name: 'x.com', content: 'mx.x.com', ttl: 30 })).toEqual({
      type: 'MX',
      name: 'x.com',
      content: 'mx.x.com',
      ttl: 60,
      priority: 10,
    });
  });
  it('rejects bad records', () => {
    expect(() => dnsRecordBody({ type: 'SOA', name: 'x', content: 'y' })).toThrow(/type/);
    expect(() => dnsRecordBody({ type: 'A', name: 'x.com', content: 'not-an-ip' })).toThrow(/IPv4/);
    expect(() =>
      dnsRecordBody({ type: 'TXT', name: 'x.com', content: 'v', proxied: true }),
    ).toThrow(/proxy/);
    expect(() => dnsRecordBody({ type: 'CNAME', name: '', content: 'y' })).toThrow(/name/);
  });
  it('prints a record line', () => {
    expect(
      dnsLine({ type: 'CNAME', name: 'www', content: 'x.pages.dev', ttl: 1, proxied: false }),
    ).toBe('CNAME www → x.pages.dev (TTL auto, proxy no)');
  });
});

describe('ids', () => {
  it('safeId and envKey refuse path tricks', () => {
    expect(safeId('my-worker', 'W')).toBe('my-worker');
    expect(() => safeId('../accounts', 'W')).toThrow(/no válido/);
    expect(() => safeId('a/b', 'W')).toThrow();
    expect(envKey('API_URL')).toBe('API_URL');
    expect(() => envKey('1BAD')).toThrow();
    expect(() => envKey('A B')).toThrow();
  });
});

describe('deployPlan', () => {
  const root = mkdtempSync(join(tmpdir(), 'zs-deploy-'));
  mkdirSync(join(root, 'dist'));
  mkdirSync(join(root, 'api'));
  writeFileSync(join(root, 'api', 'wrangler.toml'), 'name = "api"\n');

  it('plans a Worker deploy in the folder with wrangler.toml', () => {
    const p = deployPlan({ kind: 'worker', folder: 'api', env: 'staging' }, root);
    expect(p.cwd).toBe(join(root, 'api'));
    expect(p.args).toEqual(['deploy', '--env', 'staging']);
    expect(() => deployPlan({ kind: 'worker' }, root)).toThrow(/wrangler/);
  });
  it('plans a Pages deploy', () => {
    const p = deployPlan(
      { kind: 'pages', dir: 'dist', project_name: 'site', branch: 'main' },
      root,
    );
    expect(p.args).toEqual([
      'pages',
      'deploy',
      join(root, 'dist'),
      '--project-name',
      'site',
      '--commit-dirty=true',
      '--branch',
      'main',
    ]);
    expect(() => deployPlan({ kind: 'pages', dir: '../outside', project_name: 's' }, root)).toThrow(
      /dentro del proyecto/,
    );
    expect(() => deployPlan({ kind: 'pages', dir: 'dist', project_name: '--evil' }, root)).toThrow(
      /no válido/,
    );
    expect(() => deployPlan({ kind: 'pages', dir: 'missing', project_name: 's' }, root)).toThrow(
      /No existe/,
    );
  });
  it('needs an open project', () => {
    expect(() => deployPlan({ kind: 'worker' }, undefined)).toThrow(/carpeta/);
  });
});

describe('lines', () => {
  it('formats Pages and Netlify deployments', () => {
    expect(
      pagesDeploymentLine({
        id: 'd1',
        environment: 'production',
        url: 'https://d1.x.pages.dev',
        created_on: '2026-01-02T03:04:05Z',
        latest_stage: { name: 'deploy', status: 'success' },
        deployment_trigger: {
          metadata: { branch: 'main', commit_hash: 'abcdef123', commit_message: 'fix\nmore' },
        },
      }),
    ).toBe(
      'd1 · production · deploy:success · rama main @abcdef1 · 2026-01-02 03:04 · https://d1.x.pages.dev · "fix"',
    );
    expect(
      netlifyDeployLine({
        id: 'n1',
        state: 'error',
        context: 'production',
        branch: 'main',
        error_message: 'Build failed',
      }),
    ).toContain('error: Build failed');
  });
});

describe('preview', () => {
  it('read-only tools run without asking', () => {
    for (const t of deploy.readOnly) expect(deploy.preview(t, {}, cfCtx())).toBeNull();
    expect(deploy.readOnly).not.toContain('cloudflare_dns_set');
  });
  it('asks for keys first', () => {
    expect(deploy.preview('cloudflare_dns_delete', { zone: 'x.com', id: 'r' }, ctx())).toEqual({
      error: expect.stringMatching(/Cloudflare no está conectado/),
    });
    expect(deploy.preview('netlify_build', { site: 's' }, ctx())).toEqual({
      error: expect.stringMatching(/Netlify/),
    });
  });
  it('DNS changes are high risk and show the record', () => {
    const p = deploy.preview(
      'cloudflare_dns_set',
      { zone: 'x.com', type: 'A', name: 'x.com', content: '1.2.3.4' },
      cfCtx(),
    );
    expect(p).toMatchObject({ risk: 'high', command: 'x.com: A x.com → 1.2.3.4 (TTL auto)' });
    expect(p && 'allowKey' in p ? p.allowKey : undefined).toBeUndefined();
    expect(
      deploy.preview(
        'cloudflare_dns_set',
        { zone: 'x.com', type: 'A', name: 'x', content: 'bad' },
        cfCtx(),
      ),
    ).toHaveProperty('error');
    expect(
      deploy.preview('cloudflare_dns_delete', { zone: 'x.com', id: 'r1' }, cfCtx()),
    ).toMatchObject({ risk: 'high' });
  });
  it('rollbacks are high, retries and builds medium', () => {
    expect(
      deploy.preview('cloudflare_pages_rollback', { project: 'p', deployment: 'd' }, cfCtx()),
    ).toMatchObject({ risk: 'high' });
    expect(
      deploy.preview('cloudflare_pages_retry', { project: 'p', deployment: 'd' }, cfCtx()),
    ).toMatchObject({ risk: 'medium' });
    expect(deploy.preview('netlify_rollback', { site: 's', deploy: 'd' }, nlCtx())).toMatchObject({
      risk: 'high',
    });
    expect(deploy.preview('netlify_build', { site: 's' }, nlCtx())).toMatchObject({
      risk: 'medium',
      allowKey: 'netlify:build:s',
    });
  });
  it('env values are never shown', () => {
    const p = deploy.preview(
      'netlify_env_set',
      { site: 's', key: 'SECRET', value: 'hunter2' },
      nlCtx(),
    );
    expect(p).toMatchObject({ risk: 'high' });
    expect(JSON.stringify(p)).not.toContain('hunter2');
    expect(
      deploy.preview('netlify_env_set', { site: 's', key: 'bad key', value: 'v' }, nlCtx()),
    ).toHaveProperty('error');
  });
  it('wrangler deploy without a project is an error', () => {
    expect(deploy.preview('cloudflare_deploy', { kind: 'worker' }, cfCtx())).toHaveProperty(
      'error',
    );
  });
});

describe('run (mocked fetch)', () => {
  it('detects the account once and lists Workers', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/accounts?'))
        return new Response(
          JSON.stringify({ success: true, result: [{ id: 'acc1', name: 'Me' }] }),
        );
      return new Response(
        JSON.stringify({
          success: true,
          result: [
            { id: 'api', modified_on: '2026-02-01T10:00:00Z', created_on: '2026-01-01T10:00:00Z' },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const r = await deploy.run('cloudflare_workers', {}, cfCtx());
    expect(r.ok).toBe(true);
    expect(r.content).toContain('api · modificado 2026-02-01 10:00');
    await deploy.run('cloudflare_workers', {}, cfCtx());
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes('/accounts?'))).toHaveLength(1);
    expect(urls[1]).toBe('https://api.cloudflare.com/client/v4/accounts/acc1/workers/scripts');
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer cf-token-123');
    expect(r.content).not.toContain('cf-token-123');
  });
  it('creates a Netlify env var without echoing the value', async () => {
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        if (url.includes('/sites?'))
          return new Response(JSON.stringify([{ id: 'site-1', name: 'blog', account_slug: 'me' }]));
        if (url.includes('/env/API_KEY'))
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        return new Response(JSON.stringify([{ key: 'API_KEY' }]), { status: 201 });
      }),
    );
    const r = await deploy.run(
      'netlify_env_set',
      { site: 'blog', key: 'API_KEY', value: 's3cr3t-value' },
      nlCtx(),
    );
    expect(r.ok).toBe(true);
    expect(r.content).toContain('creada');
    expect(r.content).not.toContain('s3cr3t-value');
    const post = calls.at(-1)!;
    expect(post[0]).toBe('https://api.netlify.com/api/v1/accounts/me/env?site_id=site-1');
    expect(post[1].method).toBe('POST');
    expect(JSON.parse(String(post[1].body))[0]).toMatchObject({
      key: 'API_KEY',
      values: [{ value: 's3cr3t-value', context: 'all' }],
    });
  });
  it('reports a Cloudflare error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: false,
              errors: [{ code: 10000, message: 'Authentication error' }],
            }),
            { status: 403 },
          ),
      ),
    );
    const r = await deploy.run('cloudflare_dns', {}, cfCtx());
    expect(r.ok).toBe(false);
    expect(r.content).toContain('Authentication error');
  });
});
