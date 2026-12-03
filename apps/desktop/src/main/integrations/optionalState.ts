import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redact, registerSecret } from '@omni/security';
import {
  enabledByDefault,
  integrationInfo,
  mercadoPagoTestKey,
  type IntegrationId,
  type IntegrationStatus,
} from '../../shared/integrations.js';
import {
  AI_SEARCH_PROVIDERS,
  LOCAL_ONLY_NOTE,
  isWebSearchId,
  webSearchAllowed,
} from '../../shared/webSearch.js';
import type { GoogleAuth } from '../mail/googleMail.js';
import { TokenStore } from '../token-store.js';
import {
  noticeText,
  notifiers,
  optionalTest,
  session as sessionStore,
  setSessionStore,
  type SessionStore,
} from './optional.js';
import { findCli, type IntegrationCtx } from './types.js';

/**
 * The switch of each integration and its on / off options, saved in the user's settings
 * (integration-settings.json in the app's data folder, never in the keychain), plus what the
 * optional services need besides a typed key: the Google sign-in for Sheets and the Mercado
 * Libre OAuth session (both in the keychain, like the keys).
 */

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

interface SettingsFile {
  enabled: Record<string, boolean>;
  options: Record<string, Record<string, boolean>>;
}

/** The settings file: read once, written whole (atomically) on every change. */
export class IntegrationSettings {
  private data: SettingsFile = { enabled: {}, options: {} };

  constructor(private readonly file: string) {
    try {
      if (existsSync(file)) {
        const j = JSON.parse(readFileSync(file, 'utf8')) as Partial<SettingsFile>;
        this.data = {
          enabled: j.enabled && typeof j.enabled === 'object' ? j.enabled : {},
          options: j.options && typeof j.options === 'object' ? j.options : {},
        };
      }
    } catch {
      // a broken file: start again with every service at its default
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }

  /** On or off: what the user chose, else the service's default (optional ones: off). */
  enabled(id: IntegrationId): boolean {
    const v = this.data.enabled[id];
    if (typeof v === 'boolean') return v;
    const info = integrationInfo(id);
    return !!info && enabledByDefault(info);
  }

  setEnabled(id: IntegrationId, on: boolean): void {
    if (!integrationInfo(id)) throw new Error('Servicio desconocido.');
    this.data.enabled[id] = on;
    this.save();
  }

  options(id: IntegrationId): Record<string, boolean> {
    const info = integrationInfo(id);
    const saved = this.data.options[id] ?? {};
    const out: Record<string, boolean> = {};
    for (const o of info?.options ?? []) out[o.key] = saved[o.key] === true;
    return out;
  }

  setOption(id: IntegrationId, key: string, on: boolean): void {
    const info = integrationInfo(id);
    if (!info?.options?.some((o) => o.key === key)) throw new Error('Opción desconocida.');
    (this.data.options[id] ??= {})[key] = on;
    this.save();
  }
}

/**
 * Checks of the fields of the optional services, run by IntegrationKeys.set before saving
 * (throws a Spanish message). Webhooks must be the service's own https address; Mercado
 * Pago only takes test credentials; addresses lose their trailing slash.
 */
export function checkOptionalKeys(id: IntegrationId, next: Record<string, string>): void {
  const trim = (k: string) => {
    if (next[k]) next[k] = next[k]!.replace(/\/+$/, '');
  };
  switch (id) {
    case 'slack':
      if (
        !/^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]+$/.test(
          next.webhook ?? '',
        )
      )
        throw new Error(
          'La URL del webhook de Slack debe empezar con https://hooks.slack.com/services/',
        );
      return;
    case 'discord':
      if (
        !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(
          next.webhook ?? '',
        )
      )
        throw new Error(
          'La URL del webhook de Discord debe ser https://discord.com/api/webhooks/<id>/<token>',
        );
      return;
    case 'mercadopago':
      if (!mercadoPagoTestKey(next.token ?? ''))
        throw new Error(
          'Solo se aceptan credenciales de prueba de Mercado Pago (Access token TEST-…). Una credencial de producción (APP_USR-…) movería dinero real.',
        );
      return;
    case 'homeassistant':
      trim('address');
      if (!/^https?:\/\/[\w.:[\]-]+(\/[\w./-]*)?$/i.test(next.address ?? ''))
        throw new Error(
          'La dirección de Home Assistant debe ser http(s)://equipo:puerto, p. ej. http://homeassistant.local:8123',
        );
      return;
    case 'searxng':
      trim('address');
      if (!/^https?:\/\/[\w.:[\]-]+(\/[\w./~-]*)?$/i.test(next.address ?? ''))
        throw new Error(
          'La dirección de SearXNG debe ser http(s)://equipo:puerto, p. ej. http://localhost:8888',
        );
      return;
    case 'aisearch':
      if (next.provider) next.provider = next.provider.toLowerCase();
      if (next.provider && !(AI_SEARCH_PROVIDERS as readonly string[]).includes(next.provider))
        throw new Error('El proveedor debe ser perplexity, gemini u openai (o vacío).');
      if (next.model && !/^[\w.:-]{1,80}$/.test(next.model))
        throw new Error('El modelo no es válido.');
      return;
    case 'upstash':
      if (!/^https:\/\/[\w-]+\.upstash\.io$/i.test(next.url ?? ''))
        throw new Error('La REST URL de Upstash es https://<nombre>.upstash.io');
      return;
    case 'bambu':
      if (!/^[\w.-]+$/.test(next.host ?? ''))
        throw new Error('La IP de la impresora no es válida.');
      if (!/^[A-Z0-9]{8,20}$/i.test(next.serial ?? ''))
        throw new Error('El número de serie no es válido.');
      return;
    case 'mercadolibre':
      if (!/^\d{4,20}$/.test(next.clientId ?? ''))
        throw new Error('El Client ID de Mercado Libre son solo números.');
      if (!/^https:\/\//i.test(next.redirect ?? ''))
        throw new Error(
          'El Redirect URI debe ser una dirección https (la misma que pusiste en tu app).',
        );
      if (next.site && !/^M[A-Z]{2}$/.test(next.site.toUpperCase()))
        throw new Error('El país es un código como MLM (México), MLA (Argentina) o MLB (Brasil).');
      if (next.site) next.site = next.site.toUpperCase();
      return;
    case 'appstore':
      if (!/^[\w-]{8,64}$/.test(next.issuer ?? '')) throw new Error('El Issuer ID no es válido.');
      if (!/^[A-Z0-9]{6,20}$/.test(next.keyId ?? '')) throw new Error('El Key ID no es válido.');
      if (!/PRIVATE KEY/.test(next.p8 ?? '') && (next.p8 ?? '').replace(/\s/g, '').length < 100)
        throw new Error(
          'Pega el contenido completo del archivo .p8 (BEGIN PRIVATE KEY … END PRIVATE KEY).',
        );
      return;
    case 'googleplay': {
      let j: Record<string, unknown> = {};
      try {
        j = JSON.parse(next.serviceAccount ?? '') as Record<string, unknown>;
      } catch {
        throw new Error('Pega el JSON completo de la cuenta de servicio.');
      }
      if (j.type !== 'service_account' || !j.client_email || !j.private_key)
        throw new Error(
          'Ese JSON no es la llave de una cuenta de servicio (falta client_email o private_key).',
        );
      return;
    }
    default:
      return;
  }
}

/** Where Mercado Libre signs in, per country site. */
const ML_AUTH: Record<string, string> = {
  MLA: 'https://auth.mercadolibre.com.ar',
  MLB: 'https://auth.mercadolivre.com.br',
  MLC: 'https://auth.mercadolibre.cl',
  MCO: 'https://auth.mercadolibre.com.co',
  MLU: 'https://auth.mercadolibre.com.uy',
  MPE: 'https://auth.mercadolibre.com.pe',
  MLM: 'https://auth.mercadolibre.com.mx',
};

export function mercadoLibreAuthUrl(
  creds: Record<string, string>,
  challenge: string,
  state: string,
): string {
  const base = ML_AUTH[(creds.site || 'MLM').toUpperCase()] ?? ML_AUTH.MLM!;
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: creds.clientId ?? '',
    redirect_uri: creds.redirect ?? '',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  });
  return `${base}/authorization?${q}`;
}

/** The services whose tools need a CLI (connected = the program was found). */
const CLI_OF: Partial<Record<IntegrationId, string[]>> = {
  aws: ['aws'],
  fly: ['flyctl', 'fly'],
};

/**
 * Settings and the agent's view of the optional services: on / off, connected or not, the
 * "Probar conexión" check, the sign-ins that are not a typed key, and the agent's notices to
 * Slack / Discord.
 */
export class OptionalIntegrations {
  readonly settings: IntegrationSettings;
  private readonly sheets: TokenStore;
  private readonly ml: TokenStore;
  private pkce: { verifier: string; state: string } | null = null;
  private activeCache: { at: number; local: boolean; map: Map<IntegrationId, boolean> } | null =
    null;
  /** The 100 % local mode (main sets it): every search service but SearXNG stays off. */
  localOnly: () => boolean = () => false;

  constructor(
    dir: string,
    private readonly google: GoogleAuth | null,
    private readonly creds: (id: IntegrationId) => Record<string, string> | null,
  ) {
    this.settings = new IntegrationSettings(join(dir, 'integration-settings.json'));
    this.sheets = new TokenStore(join(dir, 'integration-sheets.bin'), 'integration:sheets');
    this.ml = new TokenStore(
      join(dir, 'integration-mercadolibre-session.bin'),
      'integration:mercadolibre-session',
    );
    setSessionStore('mercadolibre', this.store(this.ml));
    setSessionStore('sheets', this.store(this.sheets));
  }

  private store(t: TokenStore): SessionStore {
    return {
      get: () => {
        try {
          const raw = t.get();
          const v = raw ? (JSON.parse(raw) as Record<string, string>) : null;
          for (const k of ['refresh', 'access'])
            if (v?.[k] && v[k]!.length >= 8) registerSecret(v[k]!);
          return v;
        } catch {
          return null;
        }
      },
      set: (v) => {
        if (v) t.set(JSON.stringify(v));
        else t.delete();
        this.activeCache = null;
      },
    };
  }

  /** Adds the switch, the options and the real "connected" to a service's status. */
  decorate(s: IntegrationStatus): IntegrationStatus {
    const info = integrationInfo(s.id);
    if (!info) return s;
    const out: IntegrationStatus = {
      ...s,
      enabled: this.settings.enabled(s.id),
      ...(info.options?.length ? { options: this.settings.options(s.id) } : {}),
    };
    if (enabledByDefault(info)) return out;
    if (isWebSearchId(s.id) && !webSearchAllowed(s.id, this.localOnly()))
      return { ...out, connected: false, detail: LOCAL_ONLY_NOTE };
    const bins = CLI_OF[s.id];
    if (bins) {
      const found = bins.map((b) => findCli(b)).find(Boolean);
      return {
        ...out,
        connected: !!found,
        detail: found ? `${bins[0]}: ${found}` : `${bins[0]} no está instalado`,
      };
    }
    if (s.id === 'sheets') {
      const g = session('sheets');
      return {
        ...out,
        connected: !!g?.email,
        detail: g?.email
          ? `Sesión iniciada: ${g.email}`
          : this.google?.client()
            ? 'Sin sesión'
            : 'Falta el cliente OAuth de Google (configúralo en Correo)',
      };
    }
    if (s.id === 'mercadolibre') {
      const m = session('mercadolibre');
      const keys = s.connected;
      return {
        ...out,
        connected: keys && !!m?.refresh,
        detail: !keys
          ? undefined
          : m?.refresh
            ? `Sesión iniciada (usuario ${m.user ?? '?'})`
            : 'Falta iniciar sesión',
      };
    }
    // Nothing to type (TikTok, Printables, JLCPCB) or every field optional (Instagram).
    if (!info.fields.some((f) => !f.optional)) return { ...out, connected: true };
    return out;
  }

  /** On AND connected: the agent sees the service's tools (cached a few seconds). */
  active(id: IntegrationId, status: () => IntegrationStatus[]): boolean {
    const now = Date.now();
    const local = this.localOnly();
    if (!this.activeCache || now - this.activeCache.at > 5_000 || this.activeCache.local !== local)
      this.activeCache = {
        at: now,
        local,
        map: new Map(status().map((s) => [s.id, s.enabled === true && s.connected])),
      };
    return this.activeCache.map.get(id) ?? false;
  }

  invalidate(): void {
    this.activeCache = null;
  }

  setEnabled(id: IntegrationId, on: boolean): void {
    this.settings.setEnabled(id, on);
    this.invalidate();
  }

  setOption(id: IntegrationId, key: string, on: boolean): void {
    this.settings.setOption(id, key, on);
  }

  /** "Probar conexión": the service's read-only call. Never returns a secret. */
  async test(id: IntegrationId, ctx: IntegrationCtx): Promise<{ ok: boolean; message: string }> {
    const t = optionalTest(id);
    if (!t) return { ok: true, message: 'Este servicio no necesita conexión.' };
    try {
      return { ok: true, message: await t(ctx) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /**
   * The agent's notices (run finished or failed, build failed) to the notice services that
   * are on, connected and have "avisar cuando el agente termine" turned on. Best effort.
   */
  notifyAgent(
    kind: 'done' | 'failed' | 'build_failed',
    text: string,
    active: (id: IntegrationId) => boolean,
  ): void {
    for (const [id, send] of notifiers()) {
      if (!active(id) || !this.settings.options(id).notifyAgent) continue;
      const c = this.creds(id);
      if (c) void send(c, redact(noticeText(kind, text))).catch(() => undefined);
    }
  }

  /** Forgets what was saved besides the key (Sheets sign-in, Mercado Libre session). */
  async forget(id: IntegrationId): Promise<void> {
    if (id === 'sheets') {
      const g = session('sheets');
      if (g?.refresh && this.google) await this.google.revoke(g.refresh).catch(() => undefined);
      sessionStore('sheets')?.set(null);
    }
    if (id === 'mercadolibre') sessionStore('mercadolibre')?.set(null);
    this.invalidate();
  }

  async sheetsLogin(openUrl: (url: string) => void): Promise<void> {
    if (!this.google) throw new Error('Google no está disponible.');
    const g = await this.google.login(openUrl, `${SHEETS_SCOPE} openid email profile`);
    if (!g.scope.split(/\s+/).includes(SHEETS_SCOPE))
      throw new Error(
        'No diste permiso para las hojas de cálculo: vuelve a iniciar sesión y márcalo.',
      );
    sessionStore('sheets')?.set({ refresh: g.refresh, email: g.email });
  }

  async sheetsToken(): Promise<string | null> {
    const g = session('sheets');
    return g?.refresh && this.google ? this.google.accessToken(g.refresh) : null;
  }

  /** Mercado Libre, step 1: the sign-in page (PKCE), opened in the user's browser. */
  oauthStart(id: IntegrationId): string {
    if (id !== 'mercadolibre') throw new Error('Este servicio no usa inicio de sesión.');
    const c = this.creds('mercadolibre');
    if (!c?.clientId || !c.redirect)
      throw new Error('Guarda primero el Client ID, el Client Secret y el Redirect URI.');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(12).toString('hex');
    this.pkce = { verifier, state };
    return mercadoLibreAuthUrl(c, challenge, state);
  }

  /** Mercado Libre, step 2: the address it sent the user back to (has ?code=…). */
  async oauthFinish(id: IntegrationId, back: string): Promise<void> {
    if (id !== 'mercadolibre') throw new Error('Este servicio no usa inicio de sesión.');
    const c = this.creds('mercadolibre');
    if (!c?.clientId || !c.clientSecret || !c.redirect)
      throw new Error('Faltan el Client ID o el Client Secret.');
    if (!this.pkce) throw new Error('Pulsa primero "Iniciar sesión".');
    let code = back.trim();
    try {
      const u = new URL(code);
      const st = u.searchParams.get('state');
      if (st && st !== this.pkce.state)
        throw new Error('La dirección no corresponde a este inicio de sesión. Vuelve a empezar.');
      code = u.searchParams.get('code') ?? '';
    } catch (e) {
      if ((e as Error).message.startsWith('La dirección')) throw e;
    }
    if (!/^[\w-]{6,200}$/.test(code))
      throw new Error('No encontré el código (?code=…) en esa dirección.');
    const r = await fetch('https://api.mercadolibre.com/oauth/token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: c.clientId,
        client_secret: c.clientSecret,
        code,
        redirect_uri: c.redirect,
        code_verifier: this.pkce.verifier,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok || !j.refresh_token)
      throw new Error(
        `Mercado Libre no aceptó el código: ${String(j.message ?? j.error ?? r.status)}`,
      );
    this.pkce = null;
    sessionStore('mercadolibre')?.set({
      access: String(j.access_token ?? ''),
      refresh: String(j.refresh_token),
      until: String(Date.now() + (Number(j.expires_in) || 21_600) * 1000 - 120_000),
      user: String(j.user_id ?? ''),
    });
  }
}

function session(id: IntegrationId): Record<string, string> | null {
  return sessionStore(id)?.get() ?? null;
}
