import { describe, expect, it } from 'vitest';
import { TOOL_GROUPS, suggestGroups } from '../src/main/toolGroups.js';
import {
  INTEGRATION_GROUPS,
  INTEGRATION_MODULES,
  INTEGRATION_READ_ONLY,
  INTEGRATION_TOOLS,
  integrationPreview,
} from '../src/main/integrations/index.js';
import { formatEvent, localFile } from '../src/main/integrations/sentry.js';
import { launchOf } from '../src/main/integrations/types.js';
import { INTEGRATIONS, stripeTestKey } from '../src/shared/integrations.js';

const ctx = { root: undefined, creds: () => null };

describe('integration modules', () => {
  it('tool names and group ids are unique across every tool group', () => {
    const names = TOOL_GROUPS.flatMap((g) => g.tools.map((t) => t.name));
    expect(new Set(names).size).toBe(names.length);
    const ids = TOOL_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of INTEGRATION_GROUPS) expect(ids).toContain(g.id);
  });

  it('read-only lists only name tools of their own module', () => {
    for (const m of INTEGRATION_MODULES) {
      const own = new Set(m.tools.map((t) => t.name));
      for (const r of m.readOnly) expect(own.has(r), `${m.group.id}: ${r}`).toBe(true);
    }
  });

  it('every tool has a valid JSON-schema object and a description', () => {
    for (const t of INTEGRATION_TOOLS) {
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect((t.parameters as { type?: string }).type, t.name).toBe('object');
    }
  });

  it('a tool that changes something never runs without a card (or an error)', () => {
    for (const t of INTEGRATION_TOOLS) {
      if (INTEGRATION_READ_ONLY.has(t.name)) {
        expect(integrationPreview(t.name, {}, ctx), t.name).toBeNull();
        continue;
      }
      const p = integrationPreview(t.name, {}, ctx);
      expect(p, t.name).not.toBeNull();
    }
  });

  it('the user message loads the right groups', () => {
    expect(suggestGroups('revisa los errores de sentry')).toContain('sentry');
    expect(suggestGroups('toma el issue #42 y abre el PR')).toContain('issues');
    expect(suggestGroups('crea un producto en stripe')).toContain('stripe');
  });
});

describe('Sentry', () => {
  const files = new Set(['/p/src/app.ts']);
  const exists = (p: string) => files.has(p.replace(/\\/g, '/'));

  it('maps frame paths to files of the project', () => {
    expect(localFile('/p', { filename: 'app:///src/app.ts' }, exists)).toBe('src/app.ts');
    expect(localFile('/p', { absPath: 'webpack:///./src/app.ts' }, exists)).toBe('src/app.ts');
    expect(localFile('/p', { absPath: '/var/task/build/src/app.ts' }, exists)).toBe('src/app.ts');
    expect(localFile('/p', { absPath: 'C:\\ci\\src\\app.ts' }, exists)).toBe('src/app.ts');
    expect(localFile('/p', { filename: 'node_modules/x/app.ts' }, exists)).toBeNull();
    expect(localFile(undefined, { filename: 'src/app.ts' }, exists)).toBeNull();
  });

  it('formats the stack trace with source context of in-app frames', () => {
    const text = formatEvent(
      {
        entries: [
          {
            type: 'exception',
            data: {
              values: [
                {
                  type: 'TypeError',
                  value: "Cannot read properties of undefined (reading 'id')",
                  stacktrace: {
                    frames: [
                      { filename: 'node:internal', function: 'run', lineNo: 1 },
                      {
                        filename: 'app:///src/app.ts',
                        function: 'load',
                        lineNo: 12,
                        inApp: true,
                        context: [
                          [11, 'const u = users[0];'],
                          [12, 'return u.id;'],
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
        tags: [{ key: 'browser', value: 'Chrome' }],
      },
      '/p',
      exists,
    );
    expect(text).toContain('TypeError: Cannot read properties');
    expect(text).toContain('→ load  app:///src/app.ts:12  [archivo del proyecto: src/app.ts]');
    expect(text).toContain('>   12 | return u.id;');
    expect(text).toContain('browser=Chrome');
  });

  it('asks before changing the status of an issue', () => {
    const p = integrationPreview('sentry_update', { issue: '1', status: 'resolved' }, ctx);
    expect(p && 'risk' in p && p.risk).toBe('medium');
    expect(integrationPreview('sentry_update', { issue: '1', status: 'x' }, ctx)).toHaveProperty(
      'error',
    );
  });
});

describe('shared catalog', () => {
  it('only accepts Stripe test keys', () => {
    expect(stripeTestKey('sk_test_51Habcdefghijklmnop')).toBe(true);
    expect(stripeTestKey('rk_test_51Habcdefghijklmnop')).toBe(true);
    expect(stripeTestKey('sk_live_51Habcdefghijklmnop')).toBe(false);
    expect(stripeTestKey('pk_test_51Habcdefghijklmnop')).toBe(false);
  });

  it('every service has a unique id and a help text', () => {
    const ids = INTEGRATIONS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of INTEGRATIONS) expect(i.help.length).toBeGreaterThan(10);
  });
});

describe('CLI launching', () => {
  it('leaves real programs alone', () => {
    expect(launchOf('/usr/bin/kubectl')).toEqual({ file: '/usr/bin/kubectl', pre: [] });
  });
});
