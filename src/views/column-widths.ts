/**
 * Dragged widths of the side columns outside Write: Home's scene details and
 * the Codex entry pane (#84). Device-local on purpose (`window.localStorage`,
 * scoped by vault name), like write-layout.ts: a width dragged on a wide
 * monitor shouldn't follow the vault to a laptop. A column nobody has dragged
 * has no stored width and keeps the stylesheet's default.
 *
 * No Obsidian import, so the parsing and clamping are unit-tested.
 */

import { MessageKey, t } from "../i18n";
import { wireColumnResize } from "../lib/column-resize";

export type ColumnId = "home-side" | "codex-detail";

export interface ColumnLimits {
  min: number;
  max: number;
}

/** Each column's drag limits. The defaults live in the stylesheet. */
export const COLUMN_LIMITS: Readonly<Record<ColumnId, ColumnLimits>> = {
  "home-side": { min: 220, max: 640 },
  "codex-detail": { min: 240, max: 720 },
};

/** The content beside a column keeps at least this much, whatever it asks for. */
export const CONTENT_WIDTH_MIN = 320;

/** One arrow-key press on a focused divider. */
export const COLUMN_WIDTH_STEP = 16;

/**
 * Fit a wanted width to `limits`. `available` is the room the content and the
 * column share; when given, the content keeps `contentMin` of it. The minimum
 * wins when the two can't both hold.
 */
export function clampWidth(
  width: number,
  limits: ColumnLimits,
  available?: number,
  contentMin = CONTENT_WIDTH_MIN
): number {
  let max = limits.max;
  if (available !== undefined && Number.isFinite(available)) {
    max = Math.min(max, available - contentMin);
  }
  return Math.round(Math.max(limits.min, Math.min(width, max)));
}

export type ColumnWidths = Partial<Record<ColumnId, number>>;

/** Read stored widths, tolerating anything (older shape, hand edits, junk). */
export function parseColumnWidths(raw: string | null | undefined): ColumnWidths {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const o = parsed as Record<string, unknown>;
  const out: ColumnWidths = {};
  for (const id of Object.keys(COLUMN_LIMITS) as ColumnId[]) {
    const w = o[id];
    if (typeof w === "number" && Number.isFinite(w)) out[id] = clampWidth(w, COLUMN_LIMITS[id]);
  }
  return out;
}

/** The widths with one column's changed (null = back to the default). */
export function withColumnWidth(
  widths: ColumnWidths,
  id: ColumnId,
  width: number | null
): ColumnWidths {
  const next = { ...widths };
  if (width === null) delete next[id];
  else next[id] = clampWidth(width, COLUMN_LIMITS[id]);
  return next;
}

const key = (vaultName: string): string => `inkswell-column-widths:${vaultName}`;

export function loadColumnWidths(vaultName: string): ColumnWidths {
  try {
    return parseColumnWidths(window.localStorage.getItem(key(vaultName)));
  } catch {
    return {};
  }
}

/** Save one column's width (null = forget it), keeping the others. */
export function saveColumnWidth(vaultName: string, id: ColumnId, width: number | null): void {
  try {
    const next = withColumnWidth(loadColumnWidths(vaultName), id, width);
    window.localStorage.setItem(key(vaultName), JSON.stringify(next));
  } catch {
    /* storage unavailable: the width lasts for this session */
  }
}

/** The CSS variable each column's stylesheet width reads (default in the fallback). */
const CSS_VAR: Readonly<Record<ColumnId, string>> = {
  "home-side": "--inkswell-home-side-w",
  "codex-detail": "--inkswell-codex-detail-w",
};

const LABEL: Readonly<Record<ColumnId, MessageKey>> = {
  "home-side": "home.side.resize",
  "codex-detail": "codex.detail.resize",
};

/**
 * Make `handle` resize `column`, the column to its right, and give the column
 * the width remembered on this device. `row` is the room the content and the
 * column share (the content keeps {@link CONTENT_WIDTH_MIN} of it while
 * dragging). Not for phones: there the column is a full-width screen.
 */
export function attachColumnResize(
  handle: HTMLElement,
  column: HTMLElement,
  row: HTMLElement,
  id: ColumnId,
  vaultName: string
): void {
  // An empty value removes the variable, so the stylesheet's default applies.
  const apply = (w: number | null) => column.setCssProps({ [CSS_VAR[id]]: w === null ? "" : `${w}px` });
  apply(loadColumnWidths(vaultName)[id] ?? null);
  wireColumnResize(handle, {
    label: t(LABEL[id]),
    current: () => column.offsetWidth,
    set: (width, done) => {
      const w = width === null ? null : clampWidth(width, COLUMN_LIMITS[id], row.clientWidth);
      apply(w);
      if (done) saveColumnWidth(vaultName, id, w);
    },
    step: COLUMN_WIDTH_STEP,
  });
}
