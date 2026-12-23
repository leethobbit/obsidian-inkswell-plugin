/**
 * Saving settings without dropping what a newer build wrote (#16, #35).
 *
 * `readSettings` normalizes data.json's settings for THIS build: list ids,
 * item ids, rail destinations and option values it doesn't know are dropped or
 * reset in memory, which is right for running. Saving that normalized copy was
 * not: data.json is shared between devices, and a device still running an
 * older build (plugins update per device; a backgrounded app keeps its old code
 * for days) stripped every newer customization from the shared file, and the
 * newer devices then adopted the stripped copy.
 *
 * So the settings as last read or adopted are kept with what `readSettings`
 * made of them, and a save writes back the STORED value of every setting this
 * session hasn't changed. `listOverrides` is compared per list, so editing one
 * list doesn't rewrite the others. A setting the writer did change is saved as
 * this build has it.
 */

import { isPlainObject } from "./stored-data";

/** Settings that are compared per entry rather than as one value. */
const PER_ENTRY = new Set(["listOverrides"]);

export interface StoredSettings {
  /** The settings object exactly as data.json held it. */
  raw: Record<string, unknown>;
  /** JSON of each setting as `readSettings` made it (per entry for PER_ENTRY keys). */
  read: Map<string, string>;
}

const json = (v: unknown): string => JSON.stringify(v) ?? "undefined";

function entryKey(key: string, entry: string): string {
  return `${key}\u0000${entry}`;
}

/** Remember `raw` (as stored) and `read` (what readSettings made of it). */
export function rememberStored(raw: unknown, read: object): StoredSettings {
  const rawRec = isPlainObject(raw) ? (JSON.parse(JSON.stringify(raw)) as Record<string, unknown>) : {};
  const readMap = new Map<string, string>();
  for (const [k, v] of Object.entries(read)) {
    readMap.set(k, json(v));
    if (PER_ENTRY.has(k) && isPlainObject(v)) {
      for (const [e, ev] of Object.entries(v)) readMap.set(entryKey(k, e), json(ev));
    }
  }
  return { raw: rawRec, read: readMap };
}

/** The settings to write: unchanged settings as stored, changed ones as they are now. */
export function settingsForSave(current: object, stored: StoredSettings | null): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(current as Record<string, unknown>) };
  if (!stored) return out;
  for (const [k, v] of Object.entries(out)) {
    if (!(k in stored.raw)) continue;
    if (stored.read.get(k) === json(v)) {
      out[k] = stored.raw[k];
      continue;
    }
    const rawEntries = stored.raw[k];
    if (PER_ENTRY.has(k) && isPlainObject(v) && isPlainObject(rawEntries)) {
      const merged: Record<string, unknown> = {};
      for (const [e, ev] of Object.entries(v)) {
        merged[e] = e in rawEntries && stored.read.get(entryKey(k, e)) === json(ev) ? rawEntries[e] : ev;
      }
      out[k] = merged;
    }
  }
  return out;
}

/** The keys `persist()` writes itself; anything else at the top of data.json is kept as stored. */
const PERSISTED_KEYS: ReadonlySet<string> = new Set(["settings", "writingLog", "ideas", "activeProject"]);

/** Top-level data.json entries this build doesn't write (a newer build's), to save back untouched. */
export function storedExtras(stored: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(stored)) return out;
  for (const [k, v] of Object.entries(stored)) if (!PERSISTED_KEYS.has(k)) out[k] = v;
  return out;
}
