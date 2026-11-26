import { z } from 'zod';
import type { Prefs } from '../shared/api.js';

/**
 * Rediseño F1.5.1: validation of the accessibility and interface preferences (the 12 keys of
 * docs/rediseno, table 0.7). Kept apart from main.ts so a test can run it without Electron;
 * main.ts spreads it into the schema of 'app:setPrefs'.
 */
export const uiPrefsShape = {
  reduceMotion: z.enum(['system', 'on', 'off']),
  fontScale: z.number().int().min(80).max(200).multipleOf(10),
  colorVision: z.enum(['none', 'protan', 'deutan', 'tritan']),
  followSystemContrast: z.boolean(),
  focusRing: z.enum(['normal', 'thick']),
  largeTargets: z.boolean(),
  singleKeyShortcuts: z.boolean(),
  announce: z.enum(['off', 'brief', 'full']),
  captionsDefault: z.boolean(),
  showVersionInStatusBar: z.boolean(),
  devMode: z.boolean(),
  flags: z
    .record(z.string().max(40), z.boolean())
    .refine((f) => Object.keys(f).length <= 50, { message: 'too many flags' }),
} satisfies { [K in keyof Prefs]?: z.ZodType<Prefs[K]> };

/** The keys above, for the tests. */
export const UI_PREF_KEYS = Object.keys(uiPrefsShape) as (keyof typeof uiPrefsShape)[];
