// Rediseño F6.3.1: the smallest size a window can take grows with the text size of
// Accessibility, so at 200 % the panels still fit, but never past the screen it is on.

/** The minimum size of a window at 100 % text (BrowserWindow minWidth / minHeight). */
export const BASE_MIN = { width: 800, height: 500 } as const;

/** Share of the screen's work area the minimum may take at most (the window stays movable). */
const MAX_SHARE = 0.9;

/**
 * Pure: the minimum window size for a text size (`fontScale`, 80 … 200) on a screen whose work
 * area is `area`. Below 100 % it stays at the base size: smaller text does not need less room
 * than the layout's own fixed parts.
 */
export function windowMinSize(
  fontScale: number,
  area: { width: number; height: number },
): { width: number; height: number } {
  const scale = Number.isFinite(fontScale) ? Math.min(200, Math.max(100, fontScale)) / 100 : 1;
  const fit = (base: number, room: number) =>
    Math.max(
      Math.min(base, room),
      Math.min(Math.round(base * scale), Math.floor(room * MAX_SHARE)),
    );
  return { width: fit(BASE_MIN.width, area.width), height: fit(BASE_MIN.height, area.height) };
}
