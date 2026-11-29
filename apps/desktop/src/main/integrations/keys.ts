import { join } from 'node:path';
import { registerSecret } from '@omni/security';
import {
  INTEGRATIONS,
  integrationInfo,
  stripeTestKey,
  type IntegrationId,
  type IntegrationStatus,
} from '../../shared/integrations.js';
import { TokenStore } from '../token-store.js';
import { checkOptionalKeys } from './optionalState.js';

/**
 * The keys of the integrations: one record per service (all its fields, as JSON) in the best
 * store the system has (keychain first, see TokenStore). Secrets are registered with the
 * redactor when read, so they never show up in what the agent or the UI gets back.
 */
export class IntegrationKeys {
  private readonly stores = new Map<string, TokenStore>();
  private readonly cache = new Map<string, Record<string, string> | null>();

  constructor(private readonly dir: string) {}

  private store(id: string): TokenStore {
    let s = this.stores.get(id);
    if (!s) {
      s = new TokenStore(join(this.dir, `integration-${id}.bin`), `integration:${id}`);
      this.stores.set(id, s);
    }
    return s;
  }

  /** The saved fields of a service, or null when it is not connected. */
  get(id: IntegrationId): Record<string, string> | null {
    if (this.cache.has(id)) return this.cache.get(id) ?? null;
    let v: Record<string, string> | null = null;
    try {
      const raw = this.store(id).get();
      if (raw) v = JSON.parse(raw) as Record<string, string>;
    } catch {
      v = null;
    }
    const info = integrationInfo(id);
    if (v && info)
      for (const f of info.fields)
        if (f.secret && (v[f.key]?.length ?? 0) >= 6) registerSecret(v[f.key]!);
    this.cache.set(id, v);
    return v;
  }

  /**
   * Saves the fields typed in Settings. An empty secret field keeps the saved one (Settings
   * never gets it back to fill the box), so the user can change only the other fields.
   */
  set(id: IntegrationId, values: Record<string, string>): IntegrationStatus {
    const info = integrationInfo(id);
    if (!info || !info.fields.length) throw new Error('Este servicio no usa clave.');
    const old = this.get(id) ?? {};
    const next: Record<string, string> = {};
    for (const f of info.fields) {
      const v = (values[f.key] ?? '').trim();
      if (v) next[f.key] = v;
      else if (f.secret && old[f.key]) next[f.key] = old[f.key]!;
      if (!next[f.key] && !f.optional) throw new Error(`Falta: ${f.label}`);
    }
    checkOptionalKeys(id, next);
    if (id === 'stripe' && !stripeTestKey(next.token ?? ''))
      throw new Error(
        'Solo se aceptan claves de prueba de Stripe (sk_test_… o rk_test_…). Una clave real podría mover dinero.',
      );
    if (id === 'jira' && next.site && !/^https:\/\/[\w.-]+$/i.test(next.site.replace(/\/+$/, '')))
      throw new Error(
        'El sitio de Jira debe ser una dirección https, p. ej. https://mi-empresa.atlassian.net',
      );
    if (next.site) next.site = next.site.replace(/\/+$/, '');
    if (next.url) {
      next.url = next.url.replace(/\/+$/, '');
      if (!/^https:\/\//i.test(next.url)) throw new Error('La URL debe empezar con https://');
    }
    this.store(id).set(JSON.stringify(next));
    this.cache.delete(id);
    return this.status(id);
  }

  clear(id: IntegrationId): void {
    this.store(id).delete();
    this.cache.delete(id);
  }

  /** Settings view of one key service (CLI services are filled in by the caller). */
  status(id: IntegrationId): IntegrationStatus {
    const info = integrationInfo(id);
    const v = this.get(id);
    const values: Record<string, string> = {};
    if (info && v)
      for (const f of info.fields) if (v[f.key]) values[f.key] = f.secret ? '••••' : v[f.key]!;
    const connected =
      !!info && !!v && info.fields.filter((f) => !f.optional).every((f) => !!v[f.key]);
    return { id, connected, values };
  }

  all(): IntegrationStatus[] {
    return INTEGRATIONS.filter((i) => i.fields.length).map((i) => this.status(i.id));
  }
}
