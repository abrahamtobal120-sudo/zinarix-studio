import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analytics,
  baseUrl,
  topEventsQuery,
  topScreensQuery,
} from '../src/main/integrations/analytics.js';
import { integrationInfo } from '../src/shared/integrations.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ctx = (creds: Record<string, Record<string, string>> = {}): IntegrationCtx => ({
  creds: (id) => creds[id] ?? null,
});
const PH = ctx({ posthog: { token: 'phx_SECRET', project: '12345' } });
const PL = ctx({ plausible: { token: 'plSECRET', site: 'misitio.com' } });

type Call = { url: string; init: RequestInit };

function stubFetch(...bodies: unknown[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const b = bodies[Math.min(calls.length, bodies.length - 1)];
      calls.push({ url, init });
      return new Response(JSON.stringify(b ?? {}), { status: 200 });
    }),
  );
  return calls;
}
const hdr = (c: Call) => c.init.headers as Record<string, string>;
const body = (c: Call) => JSON.parse(String(c.init.body));

afterEach(() => vi.unstubAllGlobals());

describe('the module', () => {
  it('declares exactly the reads of the registry, all read only', () => {
    const reads = ['posthog', 'plausible'].flatMap(
      (id) => integrationInfo(id as 'posthog')!.tools!.read,
    );
    expect(new Set(analytics.readOnly)).toEqual(new Set(reads));
    expect(analytics.tools.map((t) => t.name).sort()).toEqual([...reads].sort());
    for (const t of analytics.tools) {
      expect(t.description.length).toBeLessThan(300);
      expect(analytics.preview(t.name, {}, PH)).toBeNull();
    }
  });

  it('checks the saved addresses', () => {
    expect(baseUrl('', 'https://us.posthog.com', 'X')).toBe('https://us.posthog.com');
    expect(baseUrl('https://eu.posthog.com/', 'd', 'X')).toBe('https://eu.posthog.com');
    expect(() => baseUrl('javascript:alert(1)', 'd', 'X')).toThrow();
  });
});

describe('PostHog', () => {
  it('top events: a HogQL query to the project with the personal key', async () => {
    const calls = stubFetch({
      results: [
        ['$pageview', 120],
        ['signup', 7],
      ],
    });
    const r = await analytics.run('posthog_top_events', { days: 30, limit: 5 }, PH);
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe('https://us.posthog.com/api/projects/12345/query/');
    expect(calls[0]!.init.method).toBe('POST');
    expect(hdr(calls[0]!).Authorization).toBe('Bearer phx_SECRET');
    expect(body(calls[0]!)).toEqual({
      query: { kind: 'HogQLQuery', query: topEventsQuery(30, 5) },
    });
    expect(topEventsQuery(30, 5)).toMatch(/INTERVAL 30 DAY.*LIMIT 5$/);
    expect(r.content).toContain('signup: 7');
    expect(r.content).not.toContain('SECRET');
  });

  it('top screens: pageviews by path and screens by name, with the saved region', async () => {
    const calls = stubFetch({
      results: [
        ['$pageview', '/precios', 40],
        ['$screen', 'Home', 9],
      ],
    });
    const r = await analytics.run(
      'posthog_top_screens',
      {},
      ctx({ posthog: { token: 't', project: '7', url: 'https://eu.posthog.com' } }),
    );
    expect(calls[0]!.url).toBe('https://eu.posthog.com/api/projects/7/query/');
    expect(body(calls[0]!).query.query).toBe(topScreensQuery(7, 20));
    expect(topScreensQuery(7, 20)).toContain('properties.$pathname');
    expect(topScreensQuery(7, 20)).toContain('properties.$screen_name');
    expect(r.content).toContain('página /precios: 40');
    expect(r.content).toContain('pantalla Home: 9');
  });

  it('flags: key, active and rollout', async () => {
    const calls = stubFetch({
      results: [
        { key: 'beta', active: true, filters: { groups: [{ rollout_percentage: 25 }] } },
        { key: 'old', active: false, filters: { groups: [{ rollout_percentage: null }] } },
      ],
    });
    const r = await analytics.run('posthog_flags', {}, PH);
    expect(calls[0]!.url).toBe(
      'https://us.posthog.com/api/projects/12345/feature_flags/?limit=100',
    );
    expect(calls[0]!.init.method).toBe('GET');
    expect(r.content).toContain('beta: activo · reparto 25%');
    expect(r.content).toContain('old: apagado · reparto 100%');
  });

  it('missing key or a bad project id: no call', async () => {
    const calls = stubFetch({});
    const r = await analytics.run('posthog_flags', {}, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Configuración → Integraciones → PostHog/);
    const bad = await analytics.run(
      'posthog_flags',
      {},
      ctx({ posthog: { token: 't', project: '1/../2' } }),
    );
    expect(bad.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('Plausible', () => {
  it('totals and top pages with the Stats API v2', async () => {
    const calls = stubFetch(
      { results: [{ metrics: [100, 130, 300, 45, 62], dimensions: [] }] },
      { results: [{ metrics: [60, 90], dimensions: ['/'] }] },
    );
    const r = await analytics.run('plausible_stats', { period: '30d', limit: 3 }, PL);
    expect(r.ok).toBe(true);
    expect(calls[0]!.url).toBe('https://plausible.io/api/v2/query');
    expect(hdr(calls[0]!).Authorization).toBe('Bearer plSECRET');
    expect(body(calls[0]!)).toEqual({
      site_id: 'misitio.com',
      metrics: ['visitors', 'visits', 'pageviews', 'bounce_rate', 'visit_duration'],
      date_range: '30d',
    });
    expect(body(calls[1]!)).toEqual({
      site_id: 'misitio.com',
      metrics: ['visitors', 'pageviews'],
      date_range: '30d',
      dimensions: ['event:page'],
      order_by: [['visitors', 'desc']],
      pagination: { limit: 3 },
    });
    expect(r.content).toContain('bounce_rate: 45%');
    expect(r.content).toContain('/: 60 visitantes, 90 vistas');
  });

  it('refuses unknown periods and missing keys', async () => {
    const calls = stubFetch({});
    expect((await analytics.run('plausible_stats', { period: 'forever' }, PL)).ok).toBe(false);
    const r = await analytics.run('plausible_stats', {}, ctx());
    expect(r.content).toMatch(/Plausible/);
    expect(calls).toHaveLength(0);
  });
});

describe('Probar conexión', () => {
  it('posthog names the project, plausible counts today', async () => {
    let calls = stubFetch({ name: 'Mi app' });
    expect(await analytics.tests.posthog!(PH)).toContain('Mi app');
    expect(calls[0]!.url).toBe('https://us.posthog.com/api/projects/12345/');
    calls = stubFetch({ results: [{ metrics: [12], dimensions: [] }] });
    expect(await analytics.tests.plausible!(PL)).toContain('12 visitantes');
    expect(body(calls[0]!).date_range).toBe('day');
  });
});
