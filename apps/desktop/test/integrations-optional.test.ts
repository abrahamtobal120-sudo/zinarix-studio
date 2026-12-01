import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INTEGRATIONS,
  INTEGRATION_CATEGORIES,
  OPTIONAL_TOOL_PREFIXES,
  SHARED_OPTIONAL_TOOLS,
  enabledByDefault,
  integrationInfo,
  mercadoPagoTestKey,
  optionalToolService,
  optionalToolWrites,
  type IntegrationId,
} from '../src/shared/integrations.js';
import { alwaysAsks, decide } from '../src/shared/approvalPolicy.js';
import {
  OPTIONAL_IDS,
  noticeText,
  optionalGroups,
  optionalModules,
  toolOffered,
} from '../src/main/integrations/optional.js';
import { OPTIONAL_MODULES } from '../src/main/integrations/optionalModules.js';
import { INTEGRATION_MODULES } from '../src/main/integrations/index.js';
import {
  IntegrationSettings,
  checkOptionalKeys,
  mercadoLibreAuthUrl,
} from '../src/main/integrations/optionalState.js';
import { TOOL_GROUPS, groupOffered, loadGroups, useToolsTool } from '../src/main/toolGroups.js';

const OPTIONAL = INTEGRATIONS.filter((i) => !enabledByDefault(i));
const REGISTRY_TOOLS = OPTIONAL.flatMap((i) => [
  ...(i.tools?.read ?? []),
  ...(i.tools?.write ?? []),
]);

describe('registry of the optional integrations', () => {
  it('has the 35 new services, off by default, each in a known category', () => {
    // 30 services + the 5 of web_search (Fase 2.5a).
    expect(OPTIONAL.length).toBe(35);
    const cats = new Set(INTEGRATION_CATEGORIES.map((c) => c.id));
    for (const i of OPTIONAL) {
      expect(i.enabledByDefault, i.id).toBe(false);
      expect(cats.has(i.category!), i.id).toBe(true);
      expect(i.about.length, i.id).toBeGreaterThan(10);
      expect(i.help.length, i.id).toBeGreaterThan(20);
      if (i.helpUrl) expect(i.helpUrl, i.id).toMatch(/^https:\/\//);
      expect((i.tools?.read.length ?? 0) + (i.tools?.write.length ?? 0), i.id).toBeGreaterThan(0);
    }
    expect(OPTIONAL_IDS).toEqual(OPTIONAL.map((i) => i.id));
  });

  it('keeps the first services on, as they were', () => {
    for (const id of ['sentry', 'github', 'stripe', 'figma', 'youtube'] as IntegrationId[]) {
      const info = integrationInfo(id)!;
      expect(enabledByDefault(info)).toBe(true);
      expect(info.enabledByDefault).toBeUndefined();
      expect(info.tools).toBeUndefined();
    }
  });

  it('has unique ids and tool names, and secret fields for tokens and keys', () => {
    const ids = INTEGRATIONS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Every tool has one service, but web_search, shared by the 5 search services.
    const unshared = REGISTRY_TOOLS.filter((t) => !SHARED_OPTIONAL_TOOLS.includes(t));
    expect(new Set(unshared).size).toBe(unshared.length);
    expect(SHARED_OPTIONAL_TOOLS).toEqual(['web_search']);
    for (const i of OPTIONAL)
      for (const f of i.fields)
        if (/^(token|clientSecret|p8|webhook|serviceAccount|code)$/.test(f.key))
          expect(f.secret, `${i.id}.${f.key}`).toBe(true);
  });

  it('names the service of every optional tool', () => {
    expect(optionalToolService('aws_s3_list')).toBe('aws');
    expect(optionalToolService('notify_slack')).toBe('slack');
    expect(optionalToolService('ha_call_service')).toBe('homeassistant');
    expect(optionalToolService('sentry_issues')).toBeUndefined();
    expect(optionalToolService('read_file')).toBeUndefined();
  });

  it('no tool outside the optional services starts with one of their prefixes', () => {
    const others = TOOL_GROUPS.flatMap((g) => g.tools.map((t) => t.name)).filter(
      (n) => !optionalToolService(n),
    );
    for (const n of others)
      for (const p of OPTIONAL_TOOL_PREFIXES) expect(n.startsWith(p), `${n} / ${p}`).toBe(false);
  });
});

describe('modules of the optional integrations', () => {
  it('declare exactly the tools of the registry, with the same reads', () => {
    const mods = optionalModules();
    expect(mods).toEqual(OPTIONAL_MODULES);
    const tools = mods.flatMap((m) => m.tools.map((t) => t.name));
    expect(new Set(tools)).toEqual(new Set(tools.filter((n) => optionalToolService(n))));
    for (const m of mods) {
      for (const t of m.tools) {
        const svc = optionalToolService(t.name)!;
        const info = integrationInfo(svc)!;
        expect(m.readOnly.includes(t.name), t.name).toBe(info.tools!.read.includes(t.name));
        expect(t.description.length, t.name).toBeLessThan(400);
      }
    }
  });

  it('are part of the integration modules (and so of the agent)', () => {
    for (const m of OPTIONAL_MODULES) expect(INTEGRATION_MODULES).toContain(m);
  });

  it('every tool of the registry is implemented once every group is in', () => {
    const tools = new Set(optionalModules().flatMap((m) => m.tools.map((t) => t.name)));
    const services = new Set([...tools].map((n) => optionalToolService(n)));
    // Services whose module is in: all their tools exist.
    for (const i of OPTIONAL)
      if (services.has(i.id))
        for (const n of [...i.tools!.read, ...i.tools!.write]) expect(tools.has(n), n).toBe(true);
  });
});

describe('on / off (user settings, not the keychain)', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'zs-intg-'));

  it('optional services start off, the first ones on', () => {
    const s = new IntegrationSettings(join(dir(), 'integration-settings.json'));
    expect(s.enabled('aws')).toBe(false);
    expect(s.enabled('slack')).toBe(false);
    expect(s.enabled('sentry')).toBe(true);
  });

  it('saves the switch and the options in a JSON file and reads them back', () => {
    const file = join(dir(), 'integration-settings.json');
    const a = new IntegrationSettings(file);
    a.setEnabled('neon', true);
    a.setOption('slack', 'notifyAgent', true);
    const b = new IntegrationSettings(file);
    expect(b.enabled('neon')).toBe(true);
    expect(b.enabled('render')).toBe(false);
    expect(b.options('slack')).toEqual({ notifyAgent: true });
    expect(b.options('discord')).toEqual({ notifyAgent: false });
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    expect(raw.enabled).toEqual({ neon: true });
    // Never a secret in this file: only switches.
    expect(JSON.stringify(raw)).not.toMatch(/token|key|secret/i);
    a.setEnabled('neon', false);
    expect(new IntegrationSettings(file).enabled('neon')).toBe(false);
  });

  it('refuses unknown options and services', () => {
    const s = new IntegrationSettings(join(dir(), 'x.json'));
    expect(() => s.setOption('slack', 'whatever', true)).toThrow();
    expect(() => s.setOption('neon', 'notifyAgent', true)).toThrow();
    expect(() => s.setEnabled('nope' as IntegrationId, true)).toThrow();
  });

  it('survives a broken settings file', () => {
    const d = dir();
    const file = join(d, 'integration-settings.json');
    writeFileSync(file, '{ not json');
    expect(new IntegrationSettings(file).enabled('aws')).toBe(false);
  });
});

describe('the tool filter', () => {
  const only =
    (...ids: IntegrationId[]) =>
    (id: IntegrationId) =>
      ids.includes(id);

  it('offers optional tools only when their service is active', () => {
    expect(toolOffered('aws_s3_list', only())).toBe(false);
    expect(toolOffered('aws_s3_list', only('aws'))).toBe(true);
    expect(toolOffered('neon_query', only('aws'))).toBe(false);
    // Everything else is always offered.
    expect(toolOffered('read_file', only())).toBe(true);
    expect(toolOffered('sentry_issues', only())).toBe(true);
  });

  it('hides groups made only of optional tools while they are off', () => {
    const groups = optionalGroups();
    for (const [id] of groups) {
      const off = (t: string) => toolOffered(t, only());
      expect(groupOffered(id, off), id).toBe(false);
      expect(useToolsTool(off).description).not.toContain(`- ${id}:`);
      const r = loadGroups(new Set(), [id], off);
      expect(r.ok).toBe(false);
    }
    // Groups of the rest of Zinarix stay.
    const off = (t: string) => toolOffered(t, only());
    expect(groupOffered('browser', off)).toBe(true);
    expect(useToolsTool(off).description).toContain('- browser:');
  });

  it('lists only the tools of the services that are on', () => {
    for (const [id, services] of optionalGroups()) {
      if (services.length < 2) continue;
      const on = (t: string) => toolOffered(t, only(services[0]!));
      const loaded = new Set<string>();
      const r = loadGroups(loaded, [id], on);
      expect(r.ok).toBe(true);
      expect(loaded.has(id)).toBe(true);
      const listed = /Tools: ([^.]*)\./.exec(r.content)![1]!.split(', ');
      for (const n of listed) expect(optionalToolService(n)).toBe(services[0]);
    }
  });
});

describe('approval of the optional tools', () => {
  const readOnly = new Set(OPTIONAL.flatMap((i) => i.tools!.read));

  it('reads run without asking; every write asks every time, even with full access', () => {
    for (const i of OPTIONAL) {
      for (const r of i.tools!.read) {
        expect(optionalToolWrites(r), r).toBe(false);
        expect(decide('agent', r, {}, { readOnly }), r).toBe('auto');
        expect(decide('full', r, {}, { readOnly }), r).toBe('auto');
      }
      for (const w of i.tools!.write) {
        expect(optionalToolWrites(w), w).toBe(true);
        expect(alwaysAsks(w, {}), w).toBe(true);
        expect(decide('agent', w, {}, { readOnly }), w).toBe('ask');
        expect(decide('auto', w, {}, { readOnly }), w).toBe('ask');
        expect(decide('full', w, {}, { readOnly }), w).toBe('ask');
        expect(decide('plan', w, {}, { readOnly }), w).toBe('deny');
      }
    }
  });

  it('a future tool of an optional service asks too', () => {
    expect(optionalToolWrites('aws_ec2_terminate')).toBe(true);
    expect(decide('full', 'bambu_home_axes', {}, { readOnly })).toBe('ask');
    expect(optionalToolWrites('read_file')).toBe(false);
  });

  it('the real ones: payments, publishing, machines, deploys and mail ask', () => {
    for (const w of [
      'mercadopago_test_preference',
      'instagram_publish_reel',
      'bambu_send',
      'bambu_control',
      'ha_call_service',
      'railway_redeploy',
      'fly_restart',
      'resend_send_test',
      'notify_slack',
      'aws_lambda_invoke',
      'neon_execute',
    ])
      expect(decide('full', w, {}, { readOnly }), w).toBe('ask');
  });
});

describe('field checks', () => {
  it('accepts only Mercado Pago test credentials', () => {
    expect(mercadoPagoTestKey('TEST-1234567890123456-112233-abcdefabcdef')).toBe(true);
    expect(mercadoPagoTestKey('APP_USR-1234567890123456-112233-abcdefabcdef')).toBe(false);
    expect(() =>
      checkOptionalKeys('mercadopago', { token: 'APP_USR-123456789012345678901234' }),
    ).toThrow(/prueba/);
    expect(() =>
      checkOptionalKeys('mercadopago', { token: 'TEST-1234567890123456-112233-abcdefabcdef' }),
    ).not.toThrow();
  });

  it('accepts only the services own webhook addresses', () => {
    expect(() =>
      checkOptionalKeys('slack', { webhook: 'https://hooks.slack.com/services/T0/B0/xyz' }),
    ).not.toThrow();
    expect(() =>
      checkOptionalKeys('slack', { webhook: 'https://evil.example/services/x' }),
    ).toThrow();
    expect(() =>
      checkOptionalKeys('discord', { webhook: 'https://discord.com/api/webhooks/123/abc-DEF_9' }),
    ).not.toThrow();
    expect(() =>
      checkOptionalKeys('discord', { webhook: 'http://discord.com/api/webhooks/1/a' }),
    ).toThrow();
  });

  it('allows a local http Home Assistant and trims the slash', () => {
    const v = { address: 'http://homeassistant.local:8123/', token: 'x' };
    checkOptionalKeys('homeassistant', v);
    expect(v.address).toBe('http://homeassistant.local:8123');
    expect(() => checkOptionalKeys('homeassistant', { address: 'ftp://x' })).toThrow();
  });

  it('checks the Google Play service account JSON', () => {
    expect(() => checkOptionalKeys('googleplay', { serviceAccount: '{"type":"user"}' })).toThrow();
    expect(() =>
      checkOptionalKeys('googleplay', {
        serviceAccount: JSON.stringify({
          type: 'service_account',
          client_email: 'a@b',
          private_key: 'k',
        }),
      }),
    ).not.toThrow();
  });

  it('builds the Mercado Libre sign-in with PKCE for the right country', () => {
    const u = new URL(
      mercadoLibreAuthUrl(
        { clientId: '123456', redirect: 'https://x.dev/', site: 'MLA' },
        'chal',
        'st',
      ),
    );
    expect(u.origin).toBe('https://auth.mercadolibre.com.ar');
    expect(u.searchParams.get('code_challenge')).toBe('chal');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('client_id')).toBe('123456');
    const mx = new URL(mercadoLibreAuthUrl({ clientId: '1', redirect: 'https://x' }, 'c', 's'));
    expect(mx.origin).toBe('https://auth.mercadolibre.com.mx');
  });
});

describe('notices', () => {
  it('says what happened and cuts long texts', () => {
    expect(noticeText('done', '')).toBe('✅ Zinarix: el agente terminó.');
    expect(noticeText('build_failed', 'npm run build')).toContain('falló un build');
    expect(noticeText('failed', 'x'.repeat(2000)).length).toBeLessThan(700);
  });
});
