import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildMongoScript,
  classifyRedis,
  encodeCommand,
  formatResp,
  maskUrl,
  mongoPreview,
  nosql,
  parseMongoUrl,
  parseRedisUrl,
  parseResp,
  redisExec,
  redisPreview,
  RespError,
} from '../src/main/integrations/nosql.js';

describe('RESP', () => {
  it('encodes a command as an array of bulk strings (utf8 lengths)', () => {
    expect(encodeCommand(['SET', 'k', 'ñ']).toString()).toBe(
      '*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$2\r\nñ\r\n',
    );
  });

  it('parses simple strings, errors, integers, bulk, null and nested arrays', () => {
    const buf = Buffer.from(
      '+OK\r\n-ERR nope\r\n:42\r\n$5\r\nhe\r\nl\r\n$-1\r\n*2\r\n*2\r\n:1\r\n$1\r\na\r\n*-1\r\n',
    );
    const vals = [];
    let pos = 0;
    for (;;) {
      const r = parseResp(buf, pos);
      if (!r) break;
      vals.push(r.value);
      pos = r.next;
    }
    expect(vals[0]).toBe('OK');
    expect(vals[1]).toBeInstanceOf(RespError);
    expect((vals[1] as RespError).message).toBe('ERR nope');
    expect(vals[2]).toBe(42);
    expect(vals[3]).toBe('he\r\nl');
    expect(vals[4]).toBeNull();
    expect(vals[5]).toEqual([[1, 'a'], null]);
    expect(pos).toBe(buf.length);
  });

  it('returns null for incomplete replies', () => {
    expect(parseResp(Buffer.from('$5\r\nhel'))).toBeNull();
    expect(parseResp(Buffer.from('*2\r\n:1\r\n'))).toBeNull();
    expect(parseResp(Buffer.from('+OK'))).toBeNull();
  });

  it('formats like redis-cli', () => {
    expect(formatResp(['a', [1, null]])).toBe('1) "a"\n2) 1) (integer) 1\n   2) (nil)');
    expect(formatResp(new RespError('WRONGTYPE x'))).toBe('(error) WRONGTYPE x');
  });
});

describe('redis classification and cards', () => {
  it('classifies reads, writes and dangerous commands', () => {
    expect(classifyRedis(['get', 'k'])).toBe('read');
    expect(classifyRedis(['HGETALL', 'k'])).toBe('read');
    expect(classifyRedis(['SET', 'k', 'v'])).toBe('write');
    expect(classifyRedis(['DEL', 'k'])).toBe('write');
    expect(classifyRedis(['FLUSHALL'])).toBe('danger');
    expect(classifyRedis(['config', 'set', 'x', 'y'])).toBe('danger');
    expect(classifyRedis(['MEMORY', 'USAGE', 'k'])).toBe('read');
    expect(classifyRedis(['MEMORY', 'PURGE'])).toBe('write');
  });

  it('parses urls and masks passwords', () => {
    const t = parseRedisUrl('rediss://bob:s3cr%40t!@cache.example.com:6380/2');
    expect(t).toMatchObject({
      tls: true,
      host: 'cache.example.com',
      port: 6380,
      db: 2,
      user: 'bob',
      password: 's3cr@t!',
    });
    expect(parseRedisUrl('redis://:pw123456@localhost')).toMatchObject({
      port: 6379,
      db: 0,
      // zinarix-ignore: valor falso de la prueba
      password: 'pw123456',
    });
    expect(parseRedisUrl('redis://:pw123456@localhost').user).toBeUndefined();
    // zinarix-ignore: valor falso de la prueba
    expect(maskUrl('redis://bob:hunter2@h:1/0')).toBe('redis://bob:••••@h:1/0');
    expect(maskUrl('redis://hunter2@h')).toBe('redis://••••@h');
    expect(() => parseRedisUrl('http://x')).toThrow();
  });

  it('reads are medium per host; writes high without allowKey; danger warns', () => {
    // zinarix-ignore: valor falso de la prueba
    const url = 'redis://u:topsecret99@db.local:6379/0';
    const r = redisPreview({ url, command: ['GET', 'k'] });
    expect(r).toMatchObject({ risk: 'medium', allowKey: 'redis:read:db.local:6379' });
    expect(JSON.stringify(r)).not.toContain('topsecret99');
    const w = redisPreview({ url, command: ['SET', 'k', 'v'] }) as {
      risk: string;
      allowKey?: string;
    };
    expect(w.risk).toBe('high');
    expect(w.allowKey).toBeUndefined();
    const d = redisPreview({ url, command: ['FLUSHDB'] }) as { warning: string };
    expect(d.warning).toMatch(/Cuidado/);
    expect((redisPreview({ url, command: ['KEYS', '*'] }) as { warning: string }).warning).toMatch(
      /redis_scan/,
    );
    expect(redisPreview({ url, command: ['AUTH', 'x'] })).toHaveProperty('error');
    expect(redisPreview({ url, command: ['SUBSCRIBE', 'x'] })).toHaveProperty('error');
  });
});

describe('redis over a real socket', () => {
  let server: Server;
  let port = 0;
  const seen: string[][] = [];

  beforeAll(async () => {
    server = createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          const r = parseResp(buf);
          if (!r) break;
          buf = buf.subarray(r.next);
          const cmd = r.value as string[];
          seen.push(cmd);
          const c = cmd[0]!.toUpperCase();
          if (c === 'AUTH')
            sock.write(cmd[1] === 'good' ? '+OK\r\n' : '-WRONGPASS invalid password\r\n');
          else if (c === 'SELECT') sock.write('+OK\r\n');
          else if (c === 'GET') sock.write('$5\r\nvalue\r\n');
          else if (c === 'LRANGE') sock.write('*2\r\n$1\r\na\r\n*1\r\n:7\r\n');
          else sock.write('-ERR unknown command\r\n');
        }
      });
    });
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => new Promise<void>((res) => server.close(() => res())));

  it('authenticates, selects the db and returns only the command replies', async () => {
    const t = parseRedisUrl(`redis://:good@127.0.0.1:${port}/3`);
    const out = await redisExec(t, [['GET', 'k'], ['LRANGE', 'l', '0', '-1'], ['NOPE']]);
    expect(out[0]).toBe('value');
    expect(out[1]).toEqual(['a', [7]]);
    expect(out[2]).toBeInstanceOf(RespError);
    expect(seen.slice(0, 2)).toEqual([
      ['AUTH', 'good'],
      ['SELECT', '3'],
    ]);
  });

  it('fails clearly on a wrong password', async () => {
    const t = parseRedisUrl(`redis://:badpass@127.0.0.1:${port}`);
    await expect(redisExec(t, [['GET', 'k']])).rejects.toThrow(/AUTH: WRONGPASS/);
  });

  it('runs through the module', async () => {
    const r = await nosql.run(
      'redis_command',
      { url: `redis://:good@127.0.0.1:${port}`, command: ['GET', 'k'] },
      { creds: () => null },
    );
    expect(r.ok).toBe(true);
    expect(r.content).toBe('"value"');
  });
});

describe('mongo', () => {
  it('parses urls (also several hosts and srv) and keeps the password out', () => {
    // zinarix-ignore: valor falso de la prueba
    const t = parseMongoUrl('mongodb://admin:p%40ss123@h1:27017,h2:27017/shop?replicaSet=rs0');
    expect(t).toMatchObject({ hosts: 'h1:27017,h2:27017', db: 'shop', password: 'p@ss123' });
    expect(parseMongoUrl('mongodb+srv://c0.abc.mongodb.net').db).toBe('test');
    expect(parseMongoUrl('mongodb://h/x', 'other').db).toBe('other');
    expect(() => parseMongoUrl('mongodb://h/x', 'a"b')).toThrow();
  });

  it('builds scripts where user text is only JSON data', () => {
    const evil = '"); db.dropDatabase(); ("';
    const s = buildMongoScript({
      op: 'find',
      db: 'x',
      collection: evil,
      filter: { name: evil },
      limit: 999,
    });
    expect(s).toContain('process.env.ZINARIX_MONGO_URL');
    expect(s).toContain('.limit(200)');
    // The raw text never appears unescaped: every quote of it is escaped inside literals.
    expect(s).not.toContain(evil);
    // Every user value can be recovered by parsing the literals back.
    expect(s).toContain(`getCollection(${JSON.stringify(evil)})`);
    expect(s).toContain(`EJSON.parse(${JSON.stringify(JSON.stringify({ name: evil }))}`);
    const agg = buildMongoScript({
      op: 'aggregate',
      db: 'x',
      collection: 'c',
      pipeline: [{ $match: {} }],
    });
    expect(agg).toContain('$limit');
    expect(() =>
      buildMongoScript({ op: 'aggregate', db: 'x', collection: 'c', pipeline: [{ $out: 'y' }] }),
    ).toThrow(/\$out/);
    expect(() => buildMongoScript({ op: 'find', db: 'x' })).toThrow(/collection/);
  });

  it('script does not carry the url (it goes through the environment)', () => {
    const s = buildMongoScript({ op: 'listDatabases', db: 'admin' });
    expect(s).not.toMatch(/mongodb:\/\//);
  });

  it('reads are medium per host:db, writes high, delete-all warns', () => {
    // zinarix-ignore: valor falso de la prueba
    const url = 'mongodb://u:verysecret1@db.example.com:27017/shop';
    const r = mongoPreview({ url, operation: 'find', collection: 'orders', filter: { a: 1 } });
    expect(r).toMatchObject({ risk: 'medium', allowKey: 'mongo:read:db.example.com:27017:shop' });
    expect(JSON.stringify(r)).not.toContain('verysecret1');
    const w = mongoPreview({ url, operation: 'deleteMany', collection: 'orders', filter: {} }) as {
      risk: string;
      allowKey?: string;
      warning: string;
    };
    expect(w.risk).toBe('high');
    expect(w.allowKey).toBeUndefined();
    expect(w.warning).toMatch(/TODOS/);
    expect(
      nosql.preview(
        'mongo_query',
        { url, operation: 'drop', collection: 'x' },
        { creds: () => null },
      ),
    ).toHaveProperty('error');
  });
});
