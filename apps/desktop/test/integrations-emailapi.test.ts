import { afterEach, describe, expect, it, vi } from 'vitest';
import { emailApi, testMail } from '../src/main/integrations/emailApi.js';
import { integrationInfo } from '../src/shared/integrations.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ctx = (creds: Record<string, Record<string, string>> = {}): IntegrationCtx => ({
  creds: (id) => creds[id] ?? null,
});
const RS = ctx({ resend: { token: 're_SECRET' } });
const PM = ctx({ postmark: { token: 'pm-SECRET', from: 'avisos@misitio.com' } });
const MAIL = { to: ['yo@misitio.com'], subject: 'Prueba', text: 'Hola' };

type Call = { url: string; init: RequestInit };

function stubFetch(status: number, ...bodies: unknown[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const b = bodies[Math.min(calls.length, bodies.length - 1)];
      calls.push({ url, init });
      return new Response(JSON.stringify(b ?? {}), { status });
    }),
  );
  return calls;
}
const hdr = (c: Call) => c.init.headers as Record<string, string>;
const body = (c: Call) => JSON.parse(String(c.init.body));

afterEach(() => vi.unstubAllGlobals());

describe('the module', () => {
  it('declares exactly the reads of the registry', () => {
    const reads = ['resend', 'postmark'].flatMap(
      (id) => integrationInfo(id as 'resend')!.tools!.read,
    );
    const writes = ['resend', 'postmark'].flatMap(
      (id) => integrationInfo(id as 'resend')!.tools!.write,
    );
    expect(new Set(emailApi.readOnly)).toEqual(new Set(reads));
    expect(new Set(emailApi.tools.map((t) => t.name))).toEqual(new Set([...reads, ...writes]));
    for (const t of emailApi.tools) expect(t.description.length).toBeLessThan(300);
  });
});

describe('test e-mails', () => {
  it('validate recipients, subject and text', () => {
    expect(testMail({ to: 'a@b.co, c@d.co', subject: 'x', text: 'y' }).to).toEqual([
      'a@b.co',
      'c@d.co',
    ]);
    expect(() => testMail({ ...MAIL, to: ['no-es-correo'] })).toThrow(/no válido/);
    expect(() =>
      testMail({ ...MAIL, to: Array.from({ length: 6 }, (_, i) => `u${i}@x.co`) }),
    ).toThrow(/5/);
    expect(() => testMail({ ...MAIL, subject: 'a\nBcc: x@y.z' })).toThrow();
    expect(() => testMail({ ...MAIL, text: 'x'.repeat(20_001) })).toThrow(/largo/);
    expect(() => testMail({ ...MAIL, to: ['a@b.co>, evil@x.co'] })).toThrow();
  });

  it('show the whole message on the approval card, with no "always"', () => {
    const p = emailApi.preview('resend_send_test', MAIL, RS) as {
      risk: string;
      command: string;
      allowKey?: string;
    };
    expect(p.risk).toBe('medium');
    expect(p.allowKey).toBeUndefined();
    expect(p.command).toBe(
      'De: onboarding@resend.dev\nPara: yo@misitio.com\nAsunto: Prueba\n\nHola',
    );
    const q = emailApi.preview('postmark_send_test', MAIL, PM) as { command: string };
    expect(q.command).toContain('De: avisos@misitio.com');
    expect(emailApi.preview('postmark_send_test', { ...MAIL, to: [] }, PM)).toEqual({
      error: expect.any(String),
    });
    expect(emailApi.preview('resend_emails', {}, RS)).toBeNull();
    expect(emailApi.preview('postmark_emails', {}, PM)).toBeNull();
  });
});

describe('Resend', () => {
  it('sends with the saved sender or onboarding@resend.dev', async () => {
    const calls = stubFetch(200, { id: 'em_1' });
    const r = await emailApi.run('resend_send_test', MAIL, RS);
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init.method).toBe('POST');
    expect(hdr(calls[0]!).Authorization).toBe('Bearer re_SECRET');
    expect(body(calls[0]!)).toEqual({
      from: 'onboarding@resend.dev',
      to: ['yo@misitio.com'],
      subject: 'Prueba',
      text: 'Hola',
    });
    const c2 = stubFetch(200, { id: 'em_2' });
    await emailApi.run(
      'resend_send_test',
      MAIL,
      ctx({ resend: { token: 't', from: 'Equipo <hola@misitio.com>' } }),
    );
    expect(body(c2[0]!).from).toBe('Equipo <hola@misitio.com>');
  });

  it('lists the last sends, and explains the full-access key on 401', async () => {
    const calls = stubFetch(200, {
      data: [
        { id: 'e1', to: ['a@b.co'], subject: 'Hola', last_event: 'delivered', created_at: 'hoy' },
      ],
    });
    const r = await emailApi.run('resend_emails', { limit: 5 }, RS);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails?limit=5');
    expect(r.content).toContain('delivered');
    stubFetch(401, { message: 'This API key is restricted to only send emails' });
    const d = await emailApi.run('resend_emails', {}, RS);
    expect(d.ok).toBe(false);
    expect(d.content).toMatch(/Full access/);
    expect(d.content).not.toContain('SECRET');
  });

  it('missing key: where to connect, no call', async () => {
    const calls = stubFetch(200, {});
    const r = await emailApi.run('resend_send_test', MAIL, ctx());
    expect(r.content).toMatch(/Configuración → Integraciones → Resend/);
    expect(calls).toHaveLength(0);
  });
});

describe('Postmark', () => {
  it('sends to the outbound stream with the server token', async () => {
    const calls = stubFetch(200, { MessageID: 'm1', ErrorCode: 0 });
    const r = await emailApi.run('postmark_send_test', { ...MAIL, to: ['a@b.co', 'c@d.co'] }, PM);
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe('https://api.postmarkapp.com/email');
    expect(hdr(calls[0]!)['X-Postmark-Server-Token']).toBe('pm-SECRET');
    expect(body(calls[0]!)).toEqual({
      From: 'avisos@misitio.com',
      To: 'a@b.co, c@d.co',
      Subject: 'Prueba',
      TextBody: 'Hola',
      MessageStream: 'outbound',
    });
  });

  it('gives Postmark own error message', async () => {
    stubFetch(422, { ErrorCode: 400, Message: 'The From address is not a confirmed signature.' });
    const r = await emailApi.run('postmark_send_test', MAIL, PM);
    expect(r.ok).toBe(false);
    expect(r.content).toBe('422: Postmark: The From address is not a confirmed signature.');
  });

  it('lists the last outbound messages', async () => {
    const calls = stubFetch(200, {
      TotalCount: 1,
      Messages: [{ MessageID: 'm1', Recipients: ['a@b.co'], Subject: 'S', Status: 'Sent' }],
    });
    const r = await emailApi.run('postmark_emails', { limit: 3 }, PM);
    expect(calls[0]!.url).toBe('https://api.postmarkapp.com/messages/outbound?count=3&offset=0');
    expect(r.content).toContain('Sent');
  });

  it('needs a sender too', async () => {
    const calls = stubFetch(200, {});
    const r = await emailApi.run('postmark_emails', {}, ctx({ postmark: { token: 't' } }));
    expect(r.content).toMatch(/Postmark/);
    expect(calls).toHaveLength(0);
  });
});

describe('Probar conexión', () => {
  it('resend lists domains, postmark names the server', async () => {
    let calls = stubFetch(200, { data: [{ name: 'misitio.com', status: 'verified' }] });
    expect(await emailApi.tests.resend!(RS)).toContain('misitio.com (verified)');
    expect(calls[0]!.url).toBe('https://api.resend.com/domains');
    calls = stubFetch(200, { Name: 'Producción' });
    expect(await emailApi.tests.postmark!(PM)).toContain('Producción');
    expect(calls[0]!.url).toBe('https://api.postmarkapp.com/server');
  });
});
