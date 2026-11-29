import { afterEach, describe, expect, it, vi } from 'vitest';
import { filterStates, home, serviceCall } from '../src/main/integrations/home.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.secret-ha-token-1234567890';
const ctx = (on = true): IntegrationCtx => ({
  creds: (id) =>
    on && id === 'homeassistant'
      ? { address: 'http://homeassistant.local:8123', token: TOKEN }
      : null,
});

const STATES = [
  { entity_id: 'light.sala', state: 'on', attributes: { friendly_name: 'Luz de la sala' } },
  { entity_id: 'light.cocina', state: 'off', attributes: { friendly_name: 'Cocina' } },
  { entity_id: 'lock.puerta', state: 'locked', attributes: { friendly_name: 'Puerta' } },
  { entity_id: 'sensor.temp', state: '22.5', attributes: { unit_of_measurement: '°C' } },
];

function stubFetch(reply: (url: string, init: RequestInit) => unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(reply(url, init)), { status });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Home Assistant helpers', () => {
  it('filters entities by domain and text', () => {
    expect(filterStates(STATES, 'light', '', 10).list.map((s) => s.entity_id)).toEqual([
      'light.cocina',
      'light.sala',
    ]);
    expect(filterStates(STATES, '', 'sala', 10).list).toHaveLength(1);
    expect(filterStates(STATES, '', '', 2)).toMatchObject({ total: 4 });
  });

  it('checks service calls and marks risky domains high', () => {
    expect(serviceCall({ domain: 'light', service: 'turn_on', entity_id: 'light.sala' }).risk).toBe(
      'medium',
    );
    expect(serviceCall({ domain: 'lock', service: 'unlock', entity_id: 'lock.puerta' }).risk).toBe(
      'high',
    );
    // A generic service on a lock is high too.
    expect(
      serviceCall({ domain: 'homeassistant', service: 'turn_off', entity_id: 'lock.puerta' }).risk,
    ).toBe('high');
    expect(() => serviceCall({ domain: 'light/../x', service: 'turn_on' })).toThrow();
    expect(() => serviceCall({ domain: 'light', service: 'turn_on', entity_id: 'sala' })).toThrow();
    expect(() => serviceCall({ domain: 'light', service: 'on', data: [1] })).toThrow();
  });
});

describe('Home Assistant tools', () => {
  it('lists entities with the token in the header', async () => {
    const calls = stubFetch(() => STATES);
    const r = await home.run('ha_entities', { domain: 'light' }, ctx());
    expect(r.ok).toBe(true);
    expect(r.content).toContain('light.sala · on · Luz de la sala');
    expect(r.content).not.toContain('lock.puerta');
    expect(calls[0]!.url).toBe('http://homeassistant.local:8123/api/states');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('reads one entity with attributes', async () => {
    const calls = stubFetch(() => STATES[3]);
    const r = await home.run('ha_state', { entity: 'sensor.temp' }, ctx());
    expect(r.content).toContain('unit_of_measurement');
    expect(calls[0]!.url).toBe('http://homeassistant.local:8123/api/states/sensor.temp');
    expect((await home.run('ha_state', { entity: '../config' }, ctx())).ok).toBe(false);
  });

  it('calls a service with entity_id and data', async () => {
    const calls = stubFetch(() => [{ entity_id: 'light.sala', state: 'on' }]);
    const r = await home.run(
      'ha_call_service',
      {
        domain: 'light',
        service: 'turn_on',
        entity_id: 'light.sala',
        data: { brightness_pct: 40 },
      },
      ctx(),
    );
    expect(r.ok).toBe(true);
    expect(r.content).toContain('light.sala → on');
    expect(calls[0]!.url).toBe('http://homeassistant.local:8123/api/services/light/turn_on');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      brightness_pct: 40,
      entity_id: 'light.sala',
    });
  });

  it('shows the exact call on the card, never an "always" key', () => {
    const p = home.preview(
      'ha_call_service',
      { domain: 'cover', service: 'open_cover', entity_id: 'cover.garaje' },
      ctx(),
    ) as { risk: string; command: string; allowKey?: string };
    expect(p.risk).toBe('high');
    expect(p.command).toContain('POST /api/services/cover/open_cover');
    expect(p.command).toContain('"entity_id": "cover.garaje"');
    expect(p.allowKey).toBeUndefined();
    expect(home.preview('ha_entities', {}, ctx())).toBeNull();
    expect(home.preview('ha_call_service', { domain: 'x y', service: 'a' }, ctx())).toEqual({
      error: expect.any(String),
    });
  });

  it('says where to connect when there is no token', async () => {
    const calls = stubFetch(() => ({}));
    const r = await home.run('ha_entities', {}, ctx(false));
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Configuración → Integraciones → Home Assistant/);
    expect(calls).toHaveLength(0);
  });

  it('tests the connection with two reads', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/api/')
        ? { message: 'API running.' }
        : { version: '2026.11.1', location_name: 'Casa' },
    );
    const msg = await home.tests.homeassistant!(ctx());
    expect(msg).toContain('2026.11.1');
    expect(msg).toContain('Casa');
    expect(msg).not.toContain(TOKEN);
    expect(calls.map((c) => c.init.method)).toEqual(['GET', 'GET']);
  });

  it('declares the reads of the registry', () => {
    expect(home.readOnly).toEqual(['ha_entities', 'ha_state']);
  });
});
