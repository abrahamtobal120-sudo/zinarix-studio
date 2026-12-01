import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The keychain is not touched by these tests: an in-memory TokenStore.
vi.mock('../src/main/token-store.js', () => {
  const mem = new Map<string, string>();
  return {
    TokenStore: class {
      constructor(
        _file: string,
        private readonly account: string,
      ) {}
      get() {
        return mem.get(this.account) ?? null;
      }
      set(v: string) {
        mem.set(this.account, v);
      }
      delete() {
        mem.delete(this.account);
      }
    },
  };
});

const { discordBody, notify, slackText } = await import('../src/main/integrations/notify.js');
const { OptionalIntegrations } = await import('../src/main/integrations/optionalState.js');
type Ctx = import('../src/main/integrations/types.js').IntegrationCtx;

// zinarix-ignore: valor falso de la prueba
const SLACK = 'https://hooks.slack.com/services/T000/B000/abcdefabcdef';
const DISCORD = 'https://discord.com/api/webhooks/123456/tok-EN_abc';

const ctx = (creds: Record<string, Record<string, string>> = {}): Ctx => ({
  creds: (id) => creds[id] ?? null,
});

function stubFetch(status = 200, body = 'ok') {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(status === 204 ? null : body, { status });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('message bodies', () => {
  it('escapes Slack control characters so nobody is pinged', () => {
    expect(slackText('<!channel> a & b > c')).toBe('&lt;!channel&gt; a &amp; b &gt; c');
    expect(slackText('x'.repeat(5000)).length).toBeLessThanOrEqual(3001);
  });
  it('turns Discord mentions off and cuts at 2000', () => {
    const b = discordBody('@everyone hola');
    expect(b.allowed_mentions).toEqual({ parse: [] });
    expect(discordBody('y'.repeat(3000)).content.length).toBe(2000);
  });
});

describe('notify_slack / notify_discord', () => {
  it('post the text to the saved webhook', async () => {
    const calls = stubFetch();
    const r = await notify.run(
      'notify_slack',
      { text: 'Listo el deploy' },
      ctx({ slack: { webhook: SLACK } }),
    );
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe(SLACK);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ text: 'Listo el deploy' });
    stubFetch(204, '');
    const d = await notify.run(
      'notify_discord',
      { text: 'hola' },
      ctx({ discord: { webhook: DISCORD } }),
    );
    expect(d.ok).toBe(true);
  });

  it('say where to connect when there is no webhook, and never send', async () => {
    const calls = stubFetch();
    const r = await notify.run('notify_slack', { text: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Configuración → Integraciones/);
    expect(calls).toHaveLength(0);
  });

  it('show the whole message on the approval card, which has no "always"', () => {
    const p = notify.preview('notify_discord', { text: 'Resumen del día' }, ctx()) as {
      command: string;
      allowKey?: string;
    };
    expect(p.command).toBe('Resumen del día');
    expect(p.allowKey).toBeUndefined();
    expect(notify.preview('notify_slack', { text: '' }, ctx())).toEqual({
      error: expect.any(String),
    });
  });

  it('test the connection without posting anything', async () => {
    const calls = stubFetch(400, 'no_text');
    expect(await notify.tests.slack!(ctx({ slack: { webhook: SLACK } }))).toMatch(/existe/);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({});
    stubFetch(404, 'no_service');
    await expect(notify.tests.slack!(ctx({ slack: { webhook: SLACK } }))).rejects.toThrow(
      /no existe|revocado/,
    );
    const get = stubFetch(
      200,
      JSON.stringify({ name: 'Zinarix', channel_id: '42', token: 'SECRET' }),
    );
    const msg = await notify.tests.discord!(ctx({ discord: { webhook: DISCORD } }));
    expect(msg).toContain('Zinarix');
    expect(msg).not.toContain('SECRET');
    expect(get[0]!.init.method ?? 'GET').toBe('GET');
  });
});

describe('notices when the agent finishes', () => {
  const make = (creds: Record<string, Record<string, string>>) =>
    new OptionalIntegrations(
      mkdtempSync(join(tmpdir(), 'zs-notify-')),
      null,
      (id) => creds[id] ?? null,
    );

  it('go only to services that are active and have the option on', async () => {
    const calls = stubFetch();
    const o = make({ slack: { webhook: SLACK }, discord: { webhook: DISCORD } });
    o.notifyAgent('done', 'Terminé', () => true);
    expect(calls).toHaveLength(0); // the option is off
    o.setOption('slack', 'notifyAgent', true);
    o.notifyAgent('done', 'Terminé', (id) => id === 'slack');
    o.notifyAgent('build_failed', 'pnpm build', () => false); // not active
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SLACK);
    expect(JSON.parse(String(calls[0]!.init.body)).text).toContain('el agente terminó');
  });
});
