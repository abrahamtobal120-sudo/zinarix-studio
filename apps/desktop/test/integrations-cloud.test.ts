import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

// The CLIs (aws, flyctl) are not run: runCli answers from a script per test.
const cli = vi.hoisted(() => ({
  calls: [] as { name: string; args: string[]; env?: Record<string, string> }[],
  reply: (_name: string, _args: string[]) => ({ code: 0, out: '{}', err: '' }),
}));
vi.mock('../src/main/integrations/types.js', async (orig) => {
  const real = await orig<typeof import('../src/main/integrations/types.js')>();
  return {
    ...real,
    findCli: (name: string) => (name === 'flyctl' || name === 'aws' ? `C:/bin/${name}.exe` : null),
    runCli: async (name: string, args: string[], opts: { env?: Record<string, string> } = {}) => {
      cli.calls.push({ name, args, env: opts.env });
      return cli.reply(name, args);
    },
  };
});

const { aws, awsBase } = await import('../src/main/integrations/aws.js');
const { databases, resetTursoTokens, table } =
  await import('../src/main/integrations/databases.js');
const { hosting } = await import('../src/main/integrations/hosting.js');

const ctx = (
  creds: Record<string, Record<string, string>> = {},
  root?: string,
): IntegrationCtx => ({
  root,
  creds: (id) => creds[id] ?? null,
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function stubFetch(answer: (url: string, init: RequestInit) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({
        url,
        method: init.method ?? 'GET',
        headers: (init.headers ?? {}) as Record<string, string>,
        body,
      });
      const r = answer(url, init);
      return r instanceof Response ? r : new Response(JSON.stringify(r ?? {}), { status: 200 });
    }),
  );
  return calls;
}

beforeEach(() => {
  cli.calls.length = 0;
  cli.reply = () => ({ code: 0, out: '{}', err: '' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetTursoTokens();
});

const noAllowKey = (p: unknown) => {
  expect(p).toBeTruthy();
  expect((p as { allowKey?: string }).allowKey).toBeUndefined();
  expect((p as { error?: string }).error).toBeUndefined();
};

describe('AWS (aws CLI)', () => {
  it('adds the profile and region from Settings, and checks them', () => {
    expect(awsBase({ profile: 'work', region: 'eu-west-1' })).toEqual([
      '--output',
      'json',
      '--no-cli-pager',
      '--profile',
      'work',
      '--region',
      'eu-west-1',
    ]);
    expect(awsBase(null)).toEqual(['--output', 'json', '--no-cli-pager']);
    expect(() => awsBase({ region: 'nowhere; rm' })).toThrow();
    expect(() => awsBase({ profile: '--debug' })).toThrow();
  });

  it('lists buckets, then one folder of a bucket', async () => {
    cli.reply = (_n, args) => ({
      code: 0,
      err: '',
      out: JSON.stringify(
        args[1] === 'list-buckets'
          ? { Buckets: [{ Name: 'fotos', CreationDate: '2026-01-02T00:00:00Z' }] }
          : { CommonPrefixes: [{ Prefix: 'img/' }], Contents: [{ Key: 'a.txt', Size: 2048 }] },
      ),
    });
    const r = await aws.run('aws_s3_list', {}, ctx({ aws: { profile: 'p1' } }));
    expect(r.content).toContain('fotos');
    expect(cli.calls[0]!.args).toContain('--profile');
    const o = await aws.run('aws_s3_list', { bucket: 'fotos', prefix: 'docs/' }, ctx());
    expect(o.content).toContain('📁 img/');
    expect(o.content).toContain('a.txt · 2.0 KB');
    expect(cli.calls[1]!.args.slice(0, 4)).toEqual([
      's3api',
      'list-objects-v2',
      '--bucket',
      'fotos',
    ]);
    expect((await aws.run('aws_s3_list', { bucket: '--evil' }, ctx())).ok).toBe(false);
  });

  it('reads CloudWatch events of the last minutes with a filter', async () => {
    cli.reply = () => ({
      code: 0,
      err: '',
      out: JSON.stringify({
        events: [{ timestamp: Date.UTC(2026, 0, 1), message: 'ERROR boom\n' }],
      }),
    });
    const r = await aws.run(
      'aws_logs',
      { group: '/aws/lambda/fn', filter: 'ERROR', minutes: 5 },
      ctx(),
    );
    expect(r.content).toBe('2026-01-01T00:00:00 ERROR boom');
    const args = cli.calls[0]!.args;
    expect(args).toContain('--filter-pattern');
    const start = Number(args[args.indexOf('--start-time') + 1]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
  });

  it('explains a missing login', async () => {
    cli.reply = () => ({ code: 255, out: '', err: 'Unable to locate credentials.' });
    const r = await aws.run('aws_lambda_list', {}, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/aws configure/);
  });

  it('asks for uploads and invocations every time, refusing files outside the project', () => {
    const root = mkdtempSync(join(tmpdir(), 'zs-aws-'));
    writeFileSync(join(root, 'a.zip'), 'x');
    const p = aws.preview('aws_s3_upload', { path: 'a.zip', bucket: 'mi-bucket' }, ctx({}, root));
    noAllowKey(p);
    expect((p as { action: string }).action).toBe('AWS · subir a s3://mi-bucket/a.zip');
    expect(
      aws.preview('aws_s3_upload', { path: '../x', bucket: 'mi-bucket' }, ctx({}, root)),
    ).toEqual({
      error: expect.stringMatching(/dentro del proyecto/),
    });
    const inv = aws.preview('aws_lambda_invoke', { function: 'fn', payload: { a: 1 } }, ctx());
    noAllowKey(inv);
    expect((inv as { risk: string }).risk).toBe('high');
    expect(aws.preview('aws_s3_list', {}, ctx())).toBeNull();
  });

  it('tests the connection with sts get-caller-identity', async () => {
    cli.reply = () => ({
      code: 0,
      err: '',
      out: JSON.stringify({ Account: '123', Arn: 'arn:aws:iam::123:user/ana' }),
    });
    expect(await aws.tests.aws!(ctx())).toContain('Cuenta 123');
    expect(cli.calls[0]!.args.slice(0, 2)).toEqual(['sts', 'get-caller-identity']);
  });
});

describe('Neon', () => {
  const creds = { neon: { token: 'napi_secret_key_123' } };

  it('lists projects and branches with the key', async () => {
    const calls = stubFetch((url) =>
      url.includes('/branches')
        ? { branches: [{ id: 'br-1', name: 'main', default: true, current_state: 'ready' }] }
        : { projects: [{ id: 'p-1', name: 'app', region_id: 'aws-us-east-2', pg_version: 17 }] },
    );
    expect((await databases.run('neon_projects', {}, ctx(creds))).content).toContain('p-1 · app');
    expect(calls[0]!.headers.Authorization).toBe('Bearer napi_secret_key_123');
    const b = await databases.run('neon_branches', { project: 'p-1' }, ctx(creds));
    expect(b.content).toContain('br-1 · main (por defecto)');
  });

  it('runs reads in a read-only transaction over the HTTP endpoint, never showing the password', async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith('/branches'))
        return { branches: [{ id: 'br-1', name: 'main', default: true }] };
      if (url.includes('/databases'))
        return { databases: [{ name: 'neondb', owner_name: 'owner' }] };
      if (url.includes('connection_uri'))
        return {
          // zinarix-ignore: valor falso de la prueba
          uri: 'postgresql://owner:Sup3rS3cretPw@ep-cool-1.us-east-2.aws.neon.tech/neondb?sslmode=require',
        };
      return {
        results: [{ fields: [{ name: 'n' }], rows: [['1']], command: 'SELECT', rowCount: 1 }],
      };
    });
    const r = await databases.run(
      'neon_query',
      { project: 'p-1', sql: 'select 1 as n' },
      ctx(creds),
    );
    expect(r.ok).toBe(true);
    expect(r.content).toBe('n\n1');
    const sql = calls.at(-1)!;
    expect(sql.url).toBe('https://ep-cool-1.us-east-2.aws.neon.tech/sql');
    expect(sql.headers['Neon-Batch-Read-Only']).toBe('true');
    expect(sql.body).toEqual({ queries: [{ query: 'select 1 as n', params: [] }] });
    expect(r.content).not.toContain('Sup3rS3cretPw');
    const uri = calls.find((c) => c.url.includes('connection_uri'))!;
    expect(uri.url).toContain('database_name=neondb');
    expect(uri.url).toContain('role_name=owner');
  });

  it('sends writes to neon_execute, which asks every time', async () => {
    const calls = stubFetch(() => ({}));
    const r = await databases.run(
      'neon_query',
      { project: 'p-1', sql: 'delete from users' },
      ctx(creds),
    );
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/neon_execute/);
    expect(calls).toHaveLength(0);
    const p = databases.preview(
      'neon_execute',
      { project: 'p-1', sql: 'delete from users' },
      ctx(creds),
    );
    noAllowKey(p);
    expect((p as { command: string }).command).toBe('delete from users');
    noAllowKey(
      databases.preview('neon_delete_branch', { project: 'p-1', branch: 'br-2' }, ctx(creds)),
    );
    expect(
      databases.preview('neon_delete_branch', { project: 'p-1', branch: '../x' }, ctx(creds)),
    ).toEqual({
      error: expect.any(String),
    });
  });

  it('creates a branch with a read-write compute', async () => {
    const calls = stubFetch(() => ({
      branch: { id: 'br-9', name: 'prueba' },
      endpoints: [{ host: 'ep-x.neon.tech' }],
    }));
    const r = await databases.run(
      'neon_create_branch',
      { project: 'p-1', name: 'prueba', parent: 'br-1' },
      ctx(creds),
    );
    expect(r.content).toContain('br-9');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({
      branch: { name: 'prueba', parent_id: 'br-1' },
      endpoints: [{ type: 'read_write' }],
    });
  });

  it('says where to connect without a key', async () => {
    const r = await databases.run('neon_projects', {}, ctx());
    expect(r.content).toMatch(/Configuración → Integraciones → Neon/);
  });
});

describe('PlanetScale', () => {
  const creds = { planetscale: { org: 'acme', tokenId: 'tid', token: 'pscale_tkn_x' } };
  it('uses the service token header and reads deploy requests', async () => {
    const calls = stubFetch(() => ({
      data: [
        {
          number: 3,
          branch: 'feat',
          into_branch: 'main',
          state: 'open',
          deployment_state: 'ready',
          approved: true,
        },
      ],
    }));
    const r = await databases.run('planetscale_deploy_requests', { database: 'shop' }, ctx(creds));
    expect(r.content).toContain('#3 · feat → main · open / ready · aprobada');
    expect(calls[0]!.url).toBe(
      'https://api.planetscale.com/v1/organizations/acme/databases/shop/deploy-requests?state=open&per_page=50',
    );
    expect(calls[0]!.headers.Authorization).toBe('tid:pscale_tkn_x');
  });
});

describe('Turso', () => {
  const creds = { turso: { org: 'ana', token: 'platform-token' } };
  const answer = (url: string) => {
    if (url.includes('/auth/tokens')) return { jwt: 'db-jwt-read-only-123' };
    if (url.endsWith('/databases/app'))
      return { database: { Name: 'app', Hostname: 'app-ana.turso.io' } };
    return {
      results: [
        {
          type: 'ok',
          response: {
            result: { cols: [{ name: 'id' }], rows: [[{ type: 'integer', value: '7' }]] },
          },
        },
        { type: 'ok' },
      ],
    };
  };

  it('queries with a read-only database token over the v2 pipeline', async () => {
    const calls = stubFetch(answer);
    const r = await databases.run(
      'turso_query',
      { database: 'app', sql: 'select id from t' },
      ctx(creds),
    );
    expect(r.content).toBe('id\n7');
    const tok = calls.find((c) => c.url.includes('/auth/tokens'))!;
    expect(tok.url).toContain('authorization=read-only');
    expect(tok.method).toBe('POST');
    const pipe = calls.at(-1)!;
    expect(pipe.url).toBe('https://app-ana.turso.io/v2/pipeline');
    expect(pipe.headers.Authorization).toBe('Bearer db-jwt-read-only-123');
    expect(pipe.body).toEqual({
      requests: [{ type: 'execute', stmt: { sql: 'select id from t' } }, { type: 'close' }],
    });
    expect(r.content).not.toContain('db-jwt');
  });

  it('writes only through turso_execute with a full-access token', async () => {
    const calls = stubFetch(answer);
    expect(
      (await databases.run('turso_query', { database: 'app', sql: 'drop table t' }, ctx(creds))).ok,
    ).toBe(false);
    await databases.run(
      'turso_execute',
      { database: 'app', sql: 'insert into t values (1)' },
      ctx(creds),
    );
    expect(calls.find((c) => c.url.includes('/auth/tokens'))!.url).toContain(
      'authorization=full-access',
    );
    noAllowKey(
      databases.preview(
        'turso_execute',
        { database: 'app', sql: 'insert into t values (1)' },
        ctx(creds),
      ),
    );
  });
});

describe('Upstash Redis', () => {
  const creds = { upstash: { url: 'https://eu1-x.upstash.io', token: 'up-token' } };
  it('scans keys with their types, reads one and deletes with approval', async () => {
    const calls = stubFetch((url, init) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith('/pipeline'))
        return body[0][0] === 'TYPE' && body.length === 2 && body[1][0] === 'TTL'
          ? [{ result: 'hash' }, { result: -1 }]
          : body.map(() => ({ result: 'string' }));
      if (body[0] === 'SCAN') return { result: ['0', ['a', 'b']] };
      if (body[0] === 'HGETALL') return { result: ['f', 'v'] };
      if (body[0] === 'DEL') return { result: 2 };
      return { result: null };
    });
    const k = await databases.run('upstash_keys', { pattern: 'user:*' }, ctx(creds));
    expect(k.content).toBe('a · string\nb · string');
    expect(calls[0]!.body).toEqual(['SCAN', '0', 'MATCH', 'user:*', 'COUNT', '200']);
    expect(calls[0]!.headers.Authorization).toBe('Bearer up-token');
    const g = await databases.run('upstash_get', { key: 'h' }, ctx(creds));
    expect(g.content).toContain('h · hash · sin caducidad');
    const p = databases.preview('upstash_delete', { keys: ['a', 'b'] }, ctx(creds));
    noAllowKey(p);
    expect((await databases.run('upstash_delete', { keys: ['a', 'b'] }, ctx(creds))).content).toBe(
      'Borradas 2 de 2 llaves.',
    );
  });

  it('tests with PING and DBSIZE', async () => {
    stubFetch(() => [{ result: 'PONG' }, { result: 12 }]);
    expect(await databases.tests.upstash!(ctx(creds))).toBe('PONG · 12 llaves.');
  });
});

describe('tables', () => {
  it('prints NULLs, objects and cuts at 500 rows', () => {
    expect(table(['a', 'b'], [[null, { x: 1 }]])).toBe('a | b\nNULL | {"x":1}');
    const many = Array.from({ length: 600 }, (_, i) => [i]);
    expect(table(['n'], many)).toContain('… (100 filas más)');
  });
});

describe('Railway', () => {
  const creds = { railway: { token: 'rw-token' } };
  it('sends GraphQL with the token and reads deployments', async () => {
    const calls = stubFetch(() => ({
      data: {
        deployments: {
          edges: [
            {
              node: {
                id: 'd1',
                status: 'SUCCESS',
                createdAt: '2026-11-01T10:00:00Z',
                staticUrl: 'app.up.railway.app',
                service: { name: 'web' },
                environment: { name: 'production' },
              },
            },
          ],
        },
      },
    }));
    const r = await hosting.run(
      'railway_deployments',
      { project: 'p1', service: 's1' },
      ctx(creds),
    );
    expect(r.content).toContain(
      'd1 · SUCCESS · 2026-11-01T10:00 · web / production · https://app.up.railway.app',
    );
    expect(calls[0]!.url).toBe('https://backboard.railway.com/graphql/v2');
    expect(calls[0]!.headers.Authorization).toBe('Bearer rw-token');
    expect((calls[0]!.body as { variables: unknown }).variables).toEqual({
      input: { projectId: 'p1', serviceId: 's1' },
      first: 15,
    });
  });

  it('turns GraphQL errors into a message', async () => {
    stubFetch(() => ({ errors: [{ message: 'Not Authorized' }] }));
    const r = await hosting.run('railway_projects', {}, ctx(creds));
    expect(r.ok).toBe(false);
    expect(r.content).toContain('Not Authorized');
  });

  it('redeploys only with approval', () => {
    noAllowKey(hosting.preview('railway_redeploy', { deployment: 'd1' }, ctx(creds)));
    expect(hosting.preview('railway_logs', { deployment: 'd1' }, ctx(creds))).toBeNull();
  });
});

describe('Fly.io (flyctl)', () => {
  it('lists apps with the token in the environment, never in the arguments', async () => {
    cli.reply = () => ({
      code: 0,
      err: '',
      out: JSON.stringify([
        { Name: 'api', Status: 'deployed', Organization: { Slug: 'personal' } },
      ]),
    });
    const r = await hosting.run('fly_apps', {}, ctx({ fly: { token: 'FlyV1 secret' } }));
    expect(r.content).toBe('api · personal · deployed');
    expect(cli.calls[0]!.name).toBe('flyctl');
    expect(cli.calls[0]!.args).toEqual(['apps', 'list', '--json']);
    expect(cli.calls[0]!.env).toEqual({ FLY_API_TOKEN: 'FlyV1 secret' });
    expect(cli.calls[0]!.args.join(' ')).not.toContain('secret');
  });

  it('restarts one machine or the app, with approval and checked names', async () => {
    noAllowKey(hosting.preview('fly_restart', { app: 'api', machine: '3d8d9014b32e89' }, ctx()));
    expect(hosting.preview('fly_restart', { app: 'API; rm -rf' }, ctx())).toEqual({
      error: expect.any(String),
    });
    await hosting.run('fly_restart', { app: 'api', machine: '3d8d9014b32e89' }, ctx());
    expect(cli.calls[0]!.args).toEqual(['machine', 'restart', '3d8d9014b32e89', '-a', 'api']);
    await hosting.run('fly_restart', { app: 'api' }, ctx());
    expect(cli.calls[1]!.args).toEqual(['apps', 'restart', 'api']);
  });
});

describe('Render', () => {
  const creds = { render: { token: 'rnd_key' } };
  it('reads logs of a service with its owner id', async () => {
    const calls = stubFetch((url) =>
      url.includes('/logs?')
        ? {
            logs: [
              { timestamp: '2026-11-01T10:00:02Z', message: 'b' },
              { timestamp: '2026-11-01T10:00:01Z', message: 'a' },
            ],
          }
        : { id: 'srv-abcdefghij12', name: 'web', type: 'web_service', ownerId: 'tea-123' },
    );
    const r = await hosting.run('onrender_logs', { service: 'srv-abcdefghij12' }, ctx(creds));
    expect(r.content).toBe('2026-11-01T10:00:01 a\n2026-11-01T10:00:02 b');
    const logs = new URL(calls[1]!.url);
    expect(logs.searchParams.get('ownerId')).toBe('tea-123');
    expect(logs.searchParams.get('resource')).toBe('srv-abcdefghij12');
    expect(calls[0]!.headers.Authorization).toBe('Bearer rnd_key');
  });

  it('starts a deploy only with approval', async () => {
    noAllowKey(hosting.preview('onrender_deploy', { service: 'srv-abcdefghij12' }, ctx(creds)));
    expect(hosting.preview('onrender_deploy', { service: 'web' }, ctx(creds))).toEqual({
      error: expect.any(String),
    });
    const calls = stubFetch(() => ({ id: 'dep-1', status: 'created' }));
    await hosting.run(
      'onrender_deploy',
      { service: 'srv-abcdefghij12', clear_cache: true },
      ctx(creds),
    );
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({ clearCache: 'clear' });
  });
});
