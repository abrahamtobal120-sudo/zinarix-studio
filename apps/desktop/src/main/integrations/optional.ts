import {
  INTEGRATIONS,
  optionalToolServices,
  type IntegrationId,
} from '../../shared/integrations.js';
import type { IntegrationCtx, IntegrationModule } from './types.js';

/**
 * The optional integrations (AWS, Neon, Slack, Notion… see OPTIONAL_INTEGRATIONS in
 * shared/integrations.ts). They start off: the agent only sees the tools of a service the
 * user turned on in Settings → Integraciones AND connected (its key saved, its CLI found or
 * its sign-in done). Every module also has a read-only "Probar conexión" call per service.
 */

export interface OptionalModule extends IntegrationModule {
  /** One read-only call per service for "Probar conexión": returns one line for the user. */
  tests: Partial<Record<IntegrationId, (ctx: IntegrationCtx) => Promise<string>>>;
}

/** Filled by registerOptional (each module file adds itself, see optionalModules.ts). */
const MODULES: OptionalModule[] = [];

export function registerOptional(...mods: OptionalModule[]): void {
  for (const m of mods) if (!MODULES.includes(m)) MODULES.push(m);
}

export function optionalModules(): readonly OptionalModule[] {
  return MODULES;
}

/** The read-only check of a service, or undefined when it has none. */
export function optionalTest(
  id: IntegrationId,
): ((ctx: IntegrationCtx) => Promise<string>) | undefined {
  for (const m of MODULES) if (m.tests[id]) return m.tests[id];
  return undefined;
}

/**
 * Whether the agent is offered a tool now: tools of the first integrations and of the rest
 * of Zinarix always are; an optional tool only when its service is on and connected.
 */
export function toolOffered(tool: string, active: (id: IntegrationId) => boolean): boolean {
  const svcs = optionalToolServices(tool);
  // web_search belongs to every search service: offered while any of them is active.
  return !svcs.length || svcs.some((s) => active(s));
}

/** The services of each tool group made only of optional tools (hidden while all are off). */
export function optionalGroups(): Map<string, IntegrationId[]> {
  const out = new Map<string, IntegrationId[]>();
  for (const m of MODULES) {
    if (!m.tools.every((t) => optionalToolServices(t.name).length)) continue;
    out.set(m.group.id, [...new Set(m.tools.flatMap((t) => optionalToolServices(t.name)))]);
  }
  return out;
}

/** The optional services (for tests and Settings). */
export const OPTIONAL_IDS: readonly IntegrationId[] = INTEGRATIONS.filter(
  (i) => i.enabledByDefault === false,
).map((i) => i.id);

// ---------------------------------------------------------------------------------------
// Plan B of services without a usable public API (TikTok, Printables, MakerWorld, JLCPCB):
// open their upload page in the user's browser and show the file in the file manager.

export interface Desktop {
  openUrl(url: string): Promise<void>;
  showFile(path: string): void;
}

let desktop: Desktop | null = null;

/** Tests replace it; by default Electron's shell (loaded only when used). */
export function setDesktop(d: Desktop | null): void {
  desktop = d;
}

export async function getDesktop(): Promise<Desktop> {
  if (desktop) return desktop;
  const { shell } = await import('electron');
  return {
    openUrl: (url) => {
      if (!/^https:\/\//i.test(url))
        return Promise.reject(new Error(`Dirección no permitida: ${url}`));
      return shell.openExternal(url);
    },
    showFile: (path) => shell.showItemInFolder(path),
  };
}

// ---------------------------------------------------------------------------------------
// Notices of the agent (run finished, run failed, build failed) to Slack / Discord

export type Notifier = (creds: Record<string, string>, text: string) => Promise<void>;

const NOTIFIERS = new Map<IntegrationId, Notifier>();

export function registerNotifier(id: IntegrationId, send: Notifier): void {
  NOTIFIERS.set(id, send);
}

export function notifiers(): ReadonlyMap<IntegrationId, Notifier> {
  return NOTIFIERS;
}

/** The text of a notice: what happened and the start of the answer or the error. */
export function noticeText(kind: 'done' | 'failed' | 'build_failed', text: string): string {
  const head =
    kind === 'done'
      ? '✅ Zinarix: el agente terminó.'
      : kind === 'failed'
        ? '❌ Zinarix: el agente se detuvo con un error.'
        : '🔴 Zinarix: falló un build.';
  const body = text.trim().replace(/\s+\n/g, '\n');
  return body ? `${head}\n${body.length > 600 ? `${body.slice(0, 600)}…` : body}` : head;
}

// ---------------------------------------------------------------------------------------
// Sessions that are not a typed key (Mercado Libre OAuth, the Google sign-in for Sheets):
// kept by OptionalIntegrations in the keychain, reached by the modules through here.

export interface SessionStore {
  get(): Record<string, string> | null;
  set(v: Record<string, string> | null): void;
}

const SESSIONS = new Map<IntegrationId, SessionStore>();

export function setSessionStore(id: IntegrationId, s: SessionStore | null): void {
  if (s) SESSIONS.set(id, s);
  else SESSIONS.delete(id);
}

export function session(id: IntegrationId): SessionStore | undefined {
  return SESSIONS.get(id);
}
