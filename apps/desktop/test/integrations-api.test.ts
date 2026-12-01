import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiClient,
  buildRequest,
  checkExpect,
  deref,
  describeOperation,
  describeSpec,
  findOperation,
  httpDecision,
  listOperations,
  maskHeaders,
  parseSpecText,
  resolveRef,
  schemaSummary,
  serversOf,
} from '../src/main/integrations/openapi.js';

const spec = {
  openapi: '3.0.3',
  info: { title: 'Pets', version: '1.0' },
  servers: [
    { url: 'https://{region}.api.example.com/v1', variables: { region: { default: 'eu' } } },
  ],
  components: {
    securitySchemes: {
      bearer: { type: 'http', scheme: 'bearer' },
      key: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
    parameters: { Limit: { name: 'limit', in: 'query', schema: { type: 'integer' } } },
    schemas: {
      Pet: {
        type: 'object',
        required: ['name'],
        properties: {
          id: { type: 'integer', format: 'int64' },
          name: { type: 'string' },
          owner: { $ref: '#/components/schemas/Owner' },
        },
      },
      Owner: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          pets: { type: 'array', items: { $ref: '#/components/schemas/Pet' } },
        },
      },
      'a/b': { type: 'string', enum: ['x', 'y'] },
    },
  },
  security: [{ bearer: [] }],
  paths: {
    '/pets': {
      get: {
        operationId: 'listPets',
        summary: 'List pets',
        parameters: [{ $ref: '#/components/parameters/Limit' }],
      },
      post: {
        operationId: 'createPet',
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
        },
        responses: {
          '201': {
            description: 'Created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
          },
        },
      },
    },
    '/pets/{petId}': {
      parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }],
      delete: { summary: 'Delete a pet', security: [] },
    },
  },
};

const ctx = (root?: string) => ({ root, creds: () => null });

describe('openapi specs', () => {
  it('lists operations with ids, params and bodies', () => {
    const ops = listOperations(spec);
    expect(ops.map((o) => o.id)).toEqual(['listPets', 'createPet', 'DELETE /pets/{petId}']);
    expect(ops[0]!.params[0]).toMatchObject({ name: 'limit', in: 'query' });
    expect(ops[2]!.params[0]).toMatchObject({ name: 'petId', in: 'path' });
    const text = describeSpec(spec);
    expect(text).toContain('OpenAPI 3.0.3 · Pets v1.0');
    expect(text).toContain('Servidores: https://eu.api.example.com/v1');
    expect(text).toContain('bearer (http bearer)');
    expect(text).toContain('key (apiKey en header "X-API-Key")');
    expect(text).toContain('POST /pets · createPet');
    expect(text).toMatch(/cuerpo: application\/json Pet \{id: integer\(int64\), name\*: string/);
    expect(text).toContain('seguridad: ninguna');
    expect(describeSpec(spec, undefined, 'delete')).toContain('Operaciones (1 de 3');
  });

  it('resolves $refs, json-pointer escapes and cycles', () => {
    expect(resolveRef(spec, '#/components/schemas/a~1b')).toEqual({
      type: 'string',
      enum: ['x', 'y'],
    });
    expect(resolveRef(spec, 'other.json#/x')).toBeUndefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON of any shape, read deep in the test
    const pet = deref(spec, { $ref: '#/components/schemas/Pet' }, 5) as Record<string, any>;
    expect(pet['x-ref']).toBe('Pet');
    expect(pet.properties.owner['x-ref']).toBe('Owner');
    expect(pet.properties.owner.properties.pets.items).toEqual({
      $ref: '#/components/schemas/Pet',
      'x-ciclo': true,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON of any shape, read deep in the test
    const shallow = deref(spec, { $ref: '#/components/schemas/Pet' }, 1) as Record<string, any>;
    expect(shallow.properties.owner).toEqual({ $ref: '#/components/schemas/Owner' });
    expect(schemaSummary(spec, { $ref: '#/components/schemas/a~1b' })).toContain('"x"|"y"');
  });

  it('finds operations by id or METHOD path and describes them', () => {
    expect(findOperation(spec, 'createPet')?.method).toBe('POST');
    expect(findOperation(spec, 'delete /pets/{petId}')?.path).toBe('/pets/{petId}');
    expect(findOperation(spec, 'nope')).toBeNull();
    const d = describeOperation(spec, findOperation(spec, 'createPet')!);
    expect(d).toContain('"x-ref": "Pet"');
    expect(d).toContain('201: Created → Pet');
  });

  it('servers: swagger 2 and relative urls', () => {
    expect(
      serversOf({ swagger: '2.0', host: 'api.x.com', basePath: '/v2', schemes: ['http'] }),
    ).toEqual(['http://api.x.com/v2']);
    expect(
      serversOf(
        { openapi: '3.0.0', servers: [{ url: '/api' }] },
        'http://localhost:8080/openapi.json',
      ),
    ).toEqual(['http://localhost:8080/api']);
  });

  it('YAML gets a clear error asking for JSON', () => {
    expect(() => parseSpecText('openapi: 3.0.0\ninfo:\n  title: x', 'openapi.yaml')).toThrow(
      /JSON/,
    );
    expect(() => parseSpecText('{"a":1}', 'x.json')).toThrow(/OpenAPI/);
  });
});

describe('requests and approval', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'zs-api-'));
    writeFileSync(join(root, 'openapi.json'), JSON.stringify(spec));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('builds a request from spec + operation', () => {
    const r = buildRequest(
      {
        spec: 'openapi.json',
        operation: 'DELETE /pets/{petId}',
        params: { petId: 'a b' },
        base_url: 'http://localhost:3000/v1/',
      },
      ctx(root),
    );
    expect(r.method).toBe('DELETE');
    expect(r.url.toString()).toBe('http://localhost:3000/v1/pets/a%20b');
    const g = buildRequest(
      { spec: 'openapi.json', operation: 'listPets', params: { limit: 5, extra: 'x' } },
      ctx(root),
    );
    expect(g.url.toString()).toBe('https://eu.api.example.com/v1/pets?limit=5&extra=x');
    expect(() =>
      buildRequest({ spec: 'openapi.json', operation: 'DELETE /pets/{petId}' }, ctx(root)),
    ).toThrow(/petId/);
    const p = buildRequest({ url: 'http://localhost/x', method: 'post', json: { a: 1 } }, ctx());
    expect(p.headers['Content-Type']).toBe('application/json');
    expect(p.body).toBe('{"a":1}');
    expect(() => buildRequest({ url: 'file:///etc/passwd' }, ctx())).toThrow();
    expect(() => buildRequest({ url: 'http://x', headers: { a: 'b\r\nc: d' } }, ctx())).toThrow();
    expect(() => buildRequest({ url: 'http://u:p@x/' }, ctx())).toThrow();
  });

  it('decides risk and allowKey per method and host', () => {
    expect(httpDecision('GET', new URL('http://localhost:3000/a'))).toMatchObject({
      risk: 'medium',
      allowKey: 'http:local',
    });
    expect(httpDecision('HEAD', new URL('http://127.0.0.1/a'))).toMatchObject({
      risk: 'medium',
      allowKey: 'http:local',
    });
    expect(httpDecision('GET', new URL('https://api.x.com/a'))).toMatchObject({
      risk: 'medium',
      allowKey: 'http:get:api.x.com',
    });
    expect(httpDecision('POST', new URL('http://localhost:3000/a'))).toMatchObject({
      risk: 'medium',
      allowKey: 'http:POST:localhost:3000',
    });
    expect(httpDecision('POST', new URL('https://api.x.com/a'))).toEqual({
      risk: 'high',
      local: false,
    });
    expect(httpDecision('DELETE', new URL('http://localhost/a'))).toEqual({
      risk: 'high',
      local: true,
    });
  });

  it('masks secret headers in the card', () => {
    expect(maskHeaders({ Authorization: 'Bearer abcdefgh123', Accept: 'json' })).toBe(
      'Authorization: Bearer •••• (18 caracteres)\nAccept: json',
    );
    const card = apiClient.preview(
      'http_send',
      // zinarix-ignore: valor falso de la prueba
      { url: 'https://api.x.com/a', headers: { 'X-Api-Key': 'zzsecretzz42' } },
      ctx(),
    ) as Record<string, string>;
    expect(card.risk).toBe('medium');
    expect(card.allowKey).toBe('http:get:api.x.com');
    expect(card.command).not.toContain('zzsecretzz42');
    const del = apiClient.preview(
      'http_send',
      { url: 'https://api.x.com/a/1', method: 'DELETE' },
      ctx(),
    ) as Record<string, string>;
    expect(del.risk).toBe('high');
    expect(del.allowKey).toBeUndefined();
    expect(apiClient.preview('openapi_load', { source: 'openapi.json' }, ctx(root))).toBeNull();
    expect(
      apiClient.preview('openapi_load', { source: 'http://localhost:1/openapi.json' }, ctx(root)),
    ).toMatchObject({ allowKey: 'http:local' });
    expect(
      apiClient.preview(
        'http_send',
        { spec: 'http://nowhere.example/spec.json', operation: 'x' },
        ctx(root),
      ),
    ).toHaveProperty('error');
  });

  it('checks expectations', () => {
    const r = { status: 201, statusText: '', headers: [], body: '{"id":1}', ms: 1 };
    expect(checkExpect(r, undefined)).toBeNull();
    expect(checkExpect(r, { status: [200, 201], contains: '"id"' })).toBeNull();
    expect(checkExpect(r, { status: 200 })).toMatch(/200/);
    expect(checkExpect(r, { contains: 'nope' })).toMatch(/no contiene/);
  });
});

describe('collections against a local server', () => {
  let root: string;
  let server: Server;
  let base = '';
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'zs-api-'));
    server = createServer((req, res) => {
      if (req.url === '/health')
        return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      if (req.method === 'POST' && req.url === '/items')
        return void res.writeHead(201).end('created');
      res.writeHead(404).end('not found');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(root, { recursive: true, force: true });
  });

  it('http_send returns status, time and pretty JSON', async () => {
    const r = await apiClient.run('http_send', { url: `${base}/health` }, ctx(root));
    expect(r.ok).toBe(true);
    expect(r.content).toMatch(/HTTP 200 OK · \d+ ms/);
    expect(r.content).toContain('"ok": true');
  });

  it('saves, lists and runs a collection with pass/fail', async () => {
    const requests = [
      { name: 'salud', url: '{{base}}/health', expect: { status: 200, contains: 'ok' } },
      {
        name: 'crear',
        method: 'POST',
        url: '{{base}}/items',
        json: { a: 1 },
        expect: { status: 201 },
      },
      { name: 'falta', url: '{{base}}/missing' },
    ];
    const saved = await apiClient.run(
      'http_collection',
      { action: 'save', name: 'smoke', requests, vars: { base } },
      ctx(root),
    );
    expect(saved.ok).toBe(true);
    expect(saved.changed).toBe('.zinarix/http/smoke.json');
    expect(
      JSON.parse(readFileSync(join(root, '.zinarix/http/smoke.json'), 'utf8')).requests,
    ).toHaveLength(3);
    const list = await apiClient.run('http_collection', { action: 'list' }, ctx(root));
    expect(list.content).toContain('smoke · 3 peticiones');
    const card = apiClient.preview(
      'http_collection',
      { action: 'run', name: 'smoke' },
      ctx(root),
    ) as Record<string, string>;
    expect(card.risk).toBe('medium');
    expect(card.allowKey).toContain('http:local');
    const run = await apiClient.run('http_collection', { action: 'run', name: 'smoke' }, ctx(root));
    expect(run.ok).toBe(false);
    expect(run.summary).toBe('2/3 pasan');
    expect(run.content).toContain('✓ salud');
    expect(run.content).toContain('✓ crear');
    expect(run.content).toMatch(/✗ falta .*404/);
  });

  it('refuses to save literal secrets and bad names', async () => {
    const r = await apiClient.run(
      'http_collection',
      {
        action: 'save',
        name: 'x',
        requests: [
          { name: 'a', url: 'http://x', headers: { Authorization: 'Bearer realtoken123' } },
        ],
      },
      ctx(root),
    );
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/\{\{token\}\}/);
    const bad = await apiClient.run(
      'http_collection',
      { action: 'save', name: '../evil', requests: [{ url: 'http://x' }] },
      ctx(root),
    );
    expect(bad.ok).toBe(false);
  });
});
