/**
 * Set scene word targets (bulk): the pure rules. A scene's `targetWords`
 * counts as set when it's a finite number above 0, the same test Write and
 * the release list use (`src/serial/units.ts`): anything else (absent, 0, a
 * string) is "no target" and gets the new one even when keeping existing ones.
 */

/** Whether `fm` already holds a word target. */
export function hasWordTarget(fm: Record<string, unknown>): boolean {
  const v = fm["targetWords"];
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/** Whether setting `target` on `fm` would change it. */
export function wordTargetChanges(fm: Record<string, unknown>, target: number, keepExisting: boolean): boolean {
  if (keepExisting && hasWordTarget(fm)) return false;
  return fm["targetWords"] !== target;
}

/** Set `target` on `fm` in place; returns whether it changed. */
export function applyWordTarget(fm: Record<string, unknown>, target: number, keepExisting: boolean): boolean {
  if (!wordTargetChanges(fm, target, keepExisting)) return false;
  fm["targetWords"] = target;
  return true;
}

/**
 * The number typed in the dialog, as a target: a whole number above 0, or
 * null. Commas and spaces are ignored ("3,000", "3 000"); a dot is not, so
 * "2.5" is refused rather than read as 25.
 */
export function parseWordTarget(input: string): number | null {
  const cleaned = input.replace(/[\s,]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
