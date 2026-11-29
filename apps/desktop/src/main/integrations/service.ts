import { join } from 'node:path';
import {
  INTEGRATIONS,
  integrationInfo,
  type IntegrationId,
  type IntegrationStatus,
} from '../../shared/integrations.js';
import type { GoogleAuth } from '../mail/googleMail.js';
import { TokenStore } from '../token-store.js';
import { IntegrationKeys } from './keys.js';
import { OptionalIntegrations, SHEETS_SCOPE } from './optionalState.js';
import { findCli } from './types.js';

const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';

/** The program each CLI service needs (Settings shows whether it was found). */
const CLI: Partial<Record<IntegrationId, string[]>> = {
  github: ['gh'],
  firebase: ['firebase'],
  eas: ['eas'],
  kubernetes: ['kubectl'],
  kicad: ['kicad-cli'],
  itch: ['butler'],
  steam: ['steamcmd'],
};

/**
 * Settings → Integraciones and the agent's view of it: the keys (IntegrationKeys), which CLIs
 * are installed, and a separate Google sign-in for YouTube (its own refresh token with only
 * the youtube.upload scope, so Mail and Google Cloud stay as they were).
 */
export class IntegrationService {
  readonly keys: IntegrationKeys;
  /** The switches, "Probar conexión" and sign-ins of the optional services. */
  readonly optional: OptionalIntegrations;
  private readonly youtube: TokenStore;

  constructor(
    dir: string,
    private readonly google: GoogleAuth,
  ) {
    this.keys = new IntegrationKeys(dir);
    this.youtube = new TokenStore(join(dir, 'integration-youtube.bin'), 'integration:youtube');
    this.optional = new OptionalIntegrations(dir, google, (id) => this.keys.get(id));
  }

  /** Every service, with its switch (optional services start off) and options. */
  status(): IntegrationStatus[] {
    return this.baseStatus().map((s) => this.optional.decorate(s));
  }

  /** On and connected: the agent sees the tools of the service. */
  active(id: IntegrationId): boolean {
    return this.optional.active(id, () => this.status());
  }

  /** The agent finished, failed or a build failed: notices to Slack / Discord if asked. */
  notifyAgent(kind: 'done' | 'failed' | 'build_failed', text: string): void {
    this.optional.notifyAgent(kind, text, (id) => this.active(id));
  }

  /** "Probar conexión": one read-only call to the service. */
  test(id: IntegrationId): Promise<{ ok: boolean; message: string }> {
    return this.optional.test(id, {
      creds: (x) => this.keys.get(x),
      google: { accessToken: (scope) => this.accessToken(scope) },
    });
  }

  setEnabled(id: IntegrationId, on: boolean): IntegrationStatus[] {
    this.optional.setEnabled(id, on);
    return this.status();
  }

  setOption(id: IntegrationId, key: string, on: boolean): IntegrationStatus[] {
    this.optional.setOption(id, key, on);
    return this.status();
  }

  private baseStatus(): IntegrationStatus[] {
    return INTEGRATIONS.map((i) => {
      const base = i.fields.length
        ? this.keys.status(i.id)
        : { id: i.id, connected: false, values: {} };
      const bins = CLI[i.id];
      if (i.id === 'youtube') {
        const yt = this.youtubeAccount();
        return {
          ...base,
          connected: !!yt,
          detail: yt
            ? `Sesión iniciada: ${yt}`
            : this.google.client()
              ? 'Sin sesión'
              : 'Falta el cliente OAuth de Google (configúralo en Correo)',
        };
      }
      if (!bins) return base;
      const found = bins.map((b) => findCli(b)).find(Boolean);
      return {
        ...base,
        // CLI services are "connected" when the program is there (its login is the CLI's).
        connected: i.fields.length ? base.connected || !!found : !!found,
        detail: found ? `${bins[0]}: ${found}` : `${bins[0]} no está instalado`,
      };
    });
  }

  set(id: IntegrationId, values: Record<string, string>): IntegrationStatus[] {
    if (!integrationInfo(id)) throw new Error('Servicio desconocido.');
    this.keys.set(id, values);
    this.optional.invalidate();
    return this.status();
  }

  clear(id: IntegrationId): IntegrationStatus[] {
    if (id === 'youtube') {
      const saved = this.youtubeSaved();
      if (saved) void this.google.revoke(saved.refresh);
      this.youtube.delete();
    } else this.keys.clear(id);
    void this.optional.forget(id);
    return this.status();
  }

  private youtubeSaved(): { refresh: string; email: string } | null {
    try {
      const raw = this.youtube.get();
      return raw ? (JSON.parse(raw) as { refresh: string; email: string }) : null;
    } catch {
      return null;
    }
  }

  private youtubeAccount(): string | null {
    return this.youtubeSaved()?.email ?? null;
  }

  async youtubeLogin(openUrl: (url: string) => void): Promise<IntegrationStatus[]> {
    const g = await this.google.login(openUrl, `${YOUTUBE_SCOPE} openid email profile`);
    if (!g.scope.split(/\s+/).includes(YOUTUBE_SCOPE))
      throw new Error('No diste permiso para subir videos: vuelve a iniciar sesión y márcalo.');
    this.youtube.set(JSON.stringify({ refresh: g.refresh, email: g.email }));
    return this.status();
  }

  /** For the agent: an access token for a scope it was granted, or null. */
  async accessToken(scope: string): Promise<string | null> {
    if (scope === SHEETS_SCOPE) return this.optional.sheetsToken();
    if (scope !== YOUTUBE_SCOPE) return null;
    const saved = this.youtubeSaved();
    return saved ? this.google.accessToken(saved.refresh) : null;
  }
}
