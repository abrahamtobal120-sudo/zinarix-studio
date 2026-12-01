import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertTestMode,
  encodeForm,
  mask,
  money,
  priceData,
  row,
  stripe,
  stripeKey,
} from '../src/main/integrations/stripe.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const TEST_KEY = 'sk_test_abcdefghijklmnop1234';
const ctx = (token?: string): IntegrationCtx => ({
  creds: (id) => (id === 'stripe' && token ? { token } : null),
});

afterEach(() => vi.unstubAllGlobals());

describe('encodeForm', () => {
  it('encodes nested objects, scalar arrays and arrays of objects', () => {
    const f = encodeForm({
      name: 'Pro',
      description: undefined,
      active: false,
      default_price_data: { unit_amount: 1999, currency: 'eur', recurring: { interval: 'month' } },
      enabled_events: ['a.b', 'c.d'],
      line_items: [{ price: 'price_1', quantity: 2 }],
      nothing: null,
    });
    expect([...f.entries()]).toEqual([
      ['name', 'Pro'],
      ['active', 'false'],
      ['default_price_data[unit_amount]', '1999'],
      ['default_price_data[currency]', 'eur'],
      ['default_price_data[recurring][interval]', 'month'],
      ['enabled_events[]', 'a.b'],
      ['enabled_events[]', 'c.d'],
      ['line_items[0][price]', 'price_1'],
      ['line_items[0][quantity]', '2'],
    ]);
    expect(f.toString()).toContain('recurring%5D%5Binterval%5D=month');
  });
});

describe('test mode only', () => {
  it('accepts only test keys', () => {
    expect(stripeKey(ctx(TEST_KEY))).toBe(TEST_KEY);
    // zinarix-ignore: valor falso de la prueba
    expect(() => stripeKey(ctx('sk_live_abcdefghijklmnop1234'))).toThrow(/modo de prueba/);
    expect(() => stripeKey(ctx('pk_test_abcdefghijklmnop1234'))).toThrow(/modo de prueba/);
    expect(() => stripeKey(ctx())).toThrow(/no está conectado/);
  });
  it('refuses live answers', () => {
    expect(() => assertTestMode({ livemode: true })).toThrow(/livemode/);
    expect(() =>
      assertTestMode({ object: 'list', data: [{ livemode: false }, { livemode: true }] }),
    ).toThrow();
    expect(() => assertTestMode({ object: 'list', data: [{ livemode: false }] })).not.toThrow();
  });
  it('run() refuses a live key without calling Stripe', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const r = await stripe.run(
      'stripe_list',
      { kind: 'products' },
      // zinarix-ignore: valor falso de la prueba
      ctx('sk_live_abcdefghijklmnop1234'),
    );
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(r.content).not.toContain('sk_live');
  });
  it('run() refuses a livemode response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ object: 'list', data: [{ id: 'prod_1', livemode: true }] }),
          ),
      ),
    );
    const r = await stripe.run('stripe_list', { kind: 'products' }, ctx(TEST_KEY));
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/livemode/);
  });
});

describe('helpers', () => {
  it('money, mask, priceData and rows', () => {
    expect(money(1999, 'eur')).toBe('19.99 EUR');
    expect(money(500, 'jpy')).toBe('500 JPY');
    expect(mask('whsec_abcdefghijklmnop')).toBe('••••mnop');
    expect(priceData({ unit_amount: 500, currency: 'USD', interval: 'month' }, true)).toEqual({
      unit_amount: 500,
      currency: 'usd',
      recurring: { interval: 'month' },
    });
    expect(priceData({}, false)).toBeNull();
    expect(() => priceData({}, true)).toThrow(/unit_amount/);
    expect(() => priceData({ unit_amount: 9.5, currency: 'usd' }, true)).toThrow(/entero/);
    expect(() => priceData({ unit_amount: 100 }, true)).toThrow(/currency/);
    expect(() => priceData({ unit_amount: 100, currency: 'usd', interval: 'hour' }, true)).toThrow(
      /interval/,
    );
    expect(
      row('prices', {
        id: 'price_1',
        product: 'prod_1',
        unit_amount: 999,
        currency: 'usd',
        recurring: { interval: 'year' },
        active: true,
      }),
    ).toBe('price_1 · prod_1 · 9.99 USD / year · activo');
  });
});

describe('preview', () => {
  it('read-only tools run without asking', () => {
    expect(stripe.preview('stripe_list', { kind: 'products' }, ctx(TEST_KEY))).toBeNull();
    expect(
      stripe.preview('stripe_get', { kind: 'products', id: 'prod_1' }, ctx(TEST_KEY)),
    ).toBeNull();
  });
  it('creating is medium with an allow key; archiving is high', () => {
    expect(
      stripe.preview(
        'stripe_create_product',
        { name: 'Pro', unit_amount: 1000, currency: 'eur', interval: 'month' },
        ctx(TEST_KEY),
      ),
    ).toMatchObject({
      risk: 'medium',
      allowKey: 'stripe:create',
      action: 'Stripe (prueba) · producto "Pro" · 10.00 EUR / month',
    });
    expect(
      stripe.preview(
        'stripe_create_price',
        { product: 'prod_1', unit_amount: 1000, currency: 'eur' },
        ctx(TEST_KEY),
      ),
    ).toMatchObject({
      risk: 'medium',
    });
    expect(
      stripe.preview('stripe_create_checkout', { price: 'price_1' }, ctx(TEST_KEY)),
    ).toMatchObject({ risk: 'medium' });
    const arch = stripe.preview('stripe_archive', { kind: 'product', id: 'prod_1' }, ctx(TEST_KEY));
    expect(arch).toMatchObject({ risk: 'high' });
    expect(arch && 'allowKey' in arch ? arch.allowKey : undefined).toBeUndefined();
  });
  it('bad calls and live keys are errors', () => {
    expect(
      // zinarix-ignore: valor falso de la prueba
      stripe.preview('stripe_create_product', { name: 'Pro' }, ctx('sk_live_abcdefghijklmnop1234')),
    ).toHaveProperty('error');
    expect(
      stripe.preview(
        'stripe_create_webhook',
        { url: 'http://x.com', enabled_events: ['*'] },
        ctx(TEST_KEY),
      ),
    ).toHaveProperty('error');
    expect(
      stripe.preview(
        'stripe_create_webhook',
        { url: 'https://x.com/wh', enabled_events: [] },
        ctx(TEST_KEY),
      ),
    ).toHaveProperty('error');
    expect(
      stripe.preview('stripe_archive', { kind: 'product', id: 'price_1' }, ctx(TEST_KEY)),
    ).toHaveProperty('error');
    expect(
      stripe.preview('stripe_create_price', { product: 'prod_1' }, ctx(TEST_KEY)),
    ).toHaveProperty('error');
  });
});

describe('run (mocked fetch)', () => {
  it('creates a webhook and masks its secret', async () => {
    const f = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'we_1',
            object: 'webhook_endpoint',
            url: 'https://x.com/wh',
            status: 'enabled',
            enabled_events: ['checkout.session.completed'],
            // zinarix-ignore: valor falso de la prueba
            secret: 'whsec_supersecretvalue9876',
            livemode: false,
          }),
        ),
    );
    vi.stubGlobal('fetch', f);
    const r = await stripe.run(
      'stripe_create_webhook',
      { url: 'https://x.com/wh', enabled_events: ['checkout.session.completed'] },
      ctx(TEST_KEY),
    );
    expect(r.ok).toBe(true);
    expect(r.content).not.toContain('supersecretvalue');
    expect(r.content).toContain('••••9876');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/webhook_endpoints');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe(
      'url=https%3A%2F%2Fx.com%2Fwh&enabled_events%5B%5D=checkout.session.completed',
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_KEY}`);
  });
  it('checkout picks subscription mode for a recurring price', async () => {
    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/prices/price_1'))
          return new Response(
            JSON.stringify({ id: 'price_1', recurring: { interval: 'month' }, livemode: false }),
          );
        bodies.push(String(init.body));
        return new Response(
          JSON.stringify({
            id: 'cs_test_1',
            mode: 'subscription',
            url: 'https://checkout.stripe.com/c/pay/cs_test_1',
            livemode: false,
          }),
        );
      }),
    );
    const r = await stripe.run('stripe_create_checkout', { price: 'price_1' }, ctx(TEST_KEY));
    expect(r.ok).toBe(true);
    expect(r.content).toContain('https://checkout.stripe.com/c/pay/cs_test_1');
    const sent = new URLSearchParams(bodies[0]);
    expect(sent.get('mode')).toBe('subscription');
    expect(sent.get('line_items[0][price]')).toBe('price_1');
    expect(sent.get('line_items[0][quantity]')).toBe('1');
  });
});
