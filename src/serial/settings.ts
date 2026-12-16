/**
 * A serial's story-level settings (`inkswell.serial`, serial-works plan D5).
 * Pure, no Obsidian import.
 *
 * Reading is lenient: a field that doesn't parse is dropped, never thrown on.
 * Writing goes through the `updateSerial` delta writer (index-writer.ts), which
 * patches field by field against the CURRENT stored block, so fields this
 * version doesn't know (a later version's) survive its edits.
 */

import { SCENE_STATUSES, SceneStatus, coerceStatus } from "../scenes/scene-meta";

export type SerialStatus = "ongoing" | "complete" | "hiatus";
export const SERIAL_STATUSES: readonly SerialStatus[] = ["ongoing", "complete", "hiatus"];

/** Days as stored: lowercase English three-letter keys (data, never displayed). */
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
/** Week order, Monday first. Index = ISO weekday − 1. */
export const WEEKDAYS: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export interface SerialSchedule {
  /** Release days, in week order. */
  days: Weekday[];
  /** Chapters released on each of those days. Absent = 1. */
  perDay?: number;
}

export interface SerialSettings {
  status?: SerialStatus;
  schedule?: SerialSchedule;
  /** The lowest scene status that counts toward the buffer. Absent = `written`. */
  bufferFrom?: SceneStatus;
  /** The planned chapter total (AO3's "12/30"). Absent = unknown ("12/?"). */
  plannedChapters?: number;
}

/** A patch for `updateSerial`: a field set to `undefined` is removed. */
export type SerialPatch = { [K in keyof SerialSettings]?: SerialSettings[K] | undefined };

/** The buffer counts from `written` unless the writer chose otherwise (user decision, 2026-12-16). */
export const DEFAULT_BUFFER_FROM: SceneStatus = "written";

const positiveInt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : undefined;

/** A stored schedule, normalized (known days only, deduped, week order), or undefined. */
export function parseSchedule(raw: unknown): SerialSchedule | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r["days"])) return undefined;
  const wanted = new Set(
    r["days"].filter((d): d is string => typeof d === "string").map((d) => d.trim().toLowerCase())
  );
  const days = WEEKDAYS.filter((d) => wanted.has(d));
  if (days.length === 0) return undefined;
  const perDay = positiveInt(r["perDay"]);
  return perDay === undefined ? { days } : { days, perDay };
}

/** Read `inkswell.serial`, dropping whatever doesn't parse. */
export function parseSerial(raw: unknown): SerialSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: SerialSettings = {};
  const status = r["status"];
  if (typeof status === "string" && (SERIAL_STATUSES as readonly string[]).includes(status)) {
    out.status = status as SerialStatus;
  }
  const schedule = parseSchedule(r["schedule"]);
  if (schedule) out.schedule = schedule;
  const bufferFrom = coerceStatus(r["bufferFrom"]);
  if (bufferFrom) out.bufferFrom = bufferFrom;
  const planned = positiveInt(r["plannedChapters"]);
  if (planned !== undefined) out.plannedChapters = planned;
  return out;
}

/** The status the buffer counts from. */
export function bufferFromOf(settings: SerialSettings): SceneStatus {
  return settings.bufferFrom ?? DEFAULT_BUFFER_FROM;
}

/** Has a scene with `status` reached `from`? A scene with no status never has. */
export function statusReached(status: SceneStatus | undefined, from: SceneStatus): boolean {
  if (!status) return false;
  return SCENE_STATUSES.indexOf(status) >= SCENE_STATUSES.indexOf(from);
}
