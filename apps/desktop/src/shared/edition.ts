import type { PaidPlan, PlanFeatures } from './plans.js';
import { AI_FEATURES, PRO_AI_FEATURES, PRO_FEATURES } from './plans.js';

/**
 * Editions: one installable app per plan. `standard` is "Varen Studio", the free download
 * that any key unlocks; `pro`, `ai` and `proai` are their own apps (own name, installer and
 * update channel), built with ZINARIX_EDITION (scripts/build-editions.mjs). An edition never
 * grants more than its plan, and its paid features still need that plan's key.
 */
export type EditionId = 'standard' | Exclude<PaidPlan, 'free'>;

export interface Edition {
  id: EditionId;
  /** Window and menu name. */
  productName: string;
  /**
   * Folder of the user's data (settings, chats, keys) inside the system's app-data folder. It
   * keeps the name from before Zinarix Studio became Varen Studio (0.8.0), so an update finds
   * everything where it was.
   */
  dataName: string;
  /** Installer and package names (no spaces). */
  slug: string;
  appId: string;
  /** Update channel (electron-builder `publish.channel`): `latest` for the standard app. */
  channel: string;
  /** The most this app can grant; undefined: no ceiling (whatever the key gives). */
  ceiling?: PlanFeatures;
  /** Plans whose key fits this app. */
  plans: PaidPlan[];
}

export const EDITIONS: Record<EditionId, Edition> = {
  standard: {
    id: 'standard',
    productName: 'Varen Studio',
    dataName: 'Zinarix Studio',
    slug: 'varen-studio',
    appId: 'dev.zinarix.studio',
    channel: 'latest',
    plans: ['free', 'pro', 'ai', 'proai'],
  },
  pro: {
    id: 'pro',
    productName: 'Varen Studio Pro',
    dataName: 'Zinarix Studio Pro',
    slug: 'varen-studio-pro',
    appId: 'dev.zinarix.studio.pro',
    channel: 'pro',
    ceiling: PRO_FEATURES,
    plans: ['pro', 'proai'],
  },
  ai: {
    id: 'ai',
    productName: 'Varen Studio AI',
    dataName: 'Zinarix Studio AI',
    slug: 'varen-studio-ai',
    appId: 'dev.zinarix.studio.ai',
    channel: 'ai',
    ceiling: AI_FEATURES,
    plans: ['ai', 'proai'],
  },
  proai: {
    id: 'proai',
    productName: 'Varen Studio Pro + AI',
    dataName: 'Zinarix Studio Pro + AI',
    slug: 'varen-studio-proai',
    appId: 'dev.zinarix.studio.proai',
    channel: 'proai',
    ceiling: PRO_AI_FEATURES,
    plans: ['proai'],
  },
};

export function editionOf(id: string | undefined): Edition {
  return id && id in EDITIONS ? EDITIONS[id as EditionId] : EDITIONS.standard;
}

/** What two feature sets have in common (a key's plan inside an edition's ceiling). */
export function clampFeatures(f: PlanFeatures, ceiling?: PlanFeatures): PlanFeatures {
  if (!ceiling) return f;
  const out: PlanFeatures = {
    maxChats: Math.min(f.maxChats, ceiling.maxChats),
    split: f.split && ceiling.split,
    windows: f.windows && ceiling.windows,
    delegation: f.delegation && ceiling.delegation,
  };
  if (f.ai && ceiling.ai) out.ai = true;
  return out;
}
