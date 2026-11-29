import type { ToolDefinition } from '@omni/shared';
import type { SystemPreview } from '../system.js';
import { apiClient } from './openapi.js';
import { deploy } from './deploy.js';
import { figma } from './figma.js';
import { firebase } from './firebase.js';
import { issues } from './issues.js';
import { kicad } from './kicad.js';
import { kube } from './kube.js';
import { nosql } from './nosql.js';
import { publish } from './publish.js';
import { sentry } from './sentry.js';
import { stores } from './stores.js';
import { stripe } from './stripe.js';
import { OPTIONAL_MODULES } from './optionalModules.js';
import { fail, type IntegrationCtx, type IntegrationModule, type ToolResult } from './types.js';

/**
 * Every integration module (Sentry, issues, Cloudflare/Netlify, Stripe, HTTP/OpenAPI,
 * Firebase, stores, Kubernetes, Figma, Redis/MongoDB, publishing, KiCad), each one a tool
 * group the agent loads when the task needs it. The agent only talks to this file.
 */
export const INTEGRATION_MODULES: readonly IntegrationModule[] = [
  sentry,
  issues,
  deploy,
  stripe,
  apiClient,
  firebase,
  stores,
  kube,
  figma,
  nosql,
  publish,
  kicad,
  // The optional services (AWS, Neon, Slack…): their tools are offered only while on.
  ...OPTIONAL_MODULES,
];

const BY_TOOL = new Map<string, IntegrationModule>();
for (const m of INTEGRATION_MODULES) for (const t of m.tools) BY_TOOL.set(t.name, m);

export const INTEGRATION_TOOLS: ToolDefinition[] = INTEGRATION_MODULES.flatMap((m) => m.tools);
export const INTEGRATION_TOOL_NAMES = new Set(BY_TOOL.keys());
export const INTEGRATION_READ_ONLY = new Set(INTEGRATION_MODULES.flatMap((m) => m.readOnly));

/** The tool groups, in the shape toolGroups.ts uses. */
export const INTEGRATION_GROUPS = INTEGRATION_MODULES.map((m) => ({ ...m.group, tools: m.tools }));

export function integrationPreview(
  name: string,
  a: Record<string, unknown>,
  ctx: IntegrationCtx,
): SystemPreview | { error: string } | null {
  const m = BY_TOOL.get(name);
  if (!m || INTEGRATION_READ_ONLY.has(name)) return null;
  try {
    // A tool that is not read-only always gets a card, even if its module forgot one.
    return (
      m.preview(name, a, ctx) ?? {
        risk: 'medium',
        warning: `La IA usará ${name} con tu cuenta del servicio.`,
        action: name,
      }
    );
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function runIntegrationTool(
  name: string,
  a: Record<string, unknown>,
  ctx: IntegrationCtx,
): Promise<ToolResult> {
  const m = BY_TOOL.get(name);
  if (!m) return fail(`Herramienta desconocida: ${name}`);
  try {
    return await m.run(name, a, ctx);
  } catch (e) {
    return fail((e as Error).message);
  }
}

export type { IntegrationCtx, ToolResult };
