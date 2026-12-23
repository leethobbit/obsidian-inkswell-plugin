/**
 * Folding a session that started from a daily backup back into the real
 * data.json once it can be read again. Pure (no Obsidian import), unit-tested.
 *
 * Why: when data.json can't be read at load — on iCloud it is often simply not
 * downloaded yet — Inkswell starts from the newest local backup, which can be
 * weeks old. The file that arrives later is the truth; the backup only stood
 * in for it. So the result is the FILE, plus whatever THIS session changed
 * since it loaded the backup (words written, a sprint, a mood, an idea, a
 * setting). Writing the backup's state over the file instead reverted the
 * writer's history to the backup's day (Discord report, 2026-12-03).
 */

import type { Idea } from "../ideation/types";
import { WritingLogData, emptyLog } from "../tracking/types";
import { isPlainObject } from "./stored-data";

/** Everything `persist()` writes to data.json. */
export interface PersistedState {
  settings: Record<string, unknown>;
  writingLog: WritingLogData;
  ideas: Idea[];
  activeProject: string | null;
}

/** Why data.json couldn't be used at load: not there (or empty), or there but unparseable. */
export type RecoveryKind = "missing" | "corrupt";

/** How long a damaged data.json (a sync tool mid-write?) gets to become readable
 *  before Inkswell gives up on it and saves over it. */
export const CORRUPT_GRACE_MS = 60_000;

/**
 * May a session running on a backup save while data.json still can't be read?
 * Never while the file is MISSING or empty: that is a file not synced to this
 * device yet (iCloud evicts files on a full phone), and writing one makes the
 * sync tool upload the stale backup over the newer copy everywhere. A DAMAGED
 * file is replaced once it has stayed damaged for {@link CORRUPT_GRACE_MS}
 * (it was kept aside as `data-unreadable-…` at load).
 */
export function recoveryMayWrite(kind: RecoveryKind, startedAt: number, now: number): boolean {
  return kind === "corrupt" && now - startedAt >= CORRUPT_GRACE_MS;
}

/** A deep, JSON-only copy (the shape data.json round-trips through anyway). */
export function cloneState(s: PersistedState): PersistedState {
  return JSON.parse(JSON.stringify(s)) as PersistedState;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Keys of `now` that differ from `loaded` (set or removed this session), applied onto `base`. */
function applyChangedKeys<T>(base: Record<string, T>, loaded: Record<string, T>, now: Record<string, T>): void {
  const keys = new Set([...Object.keys(loaded), ...Object.keys(now)]);
  for (const k of keys) {
    if (same(loaded[k], now[k])) continue;
    if (k in now) base[k] = now[k];
    else delete base[k];
  }
}

/** `base[key] += now[key] - loaded[key]` for every key whose count moved this session. */
function addDeltas(base: Record<string, number>, loaded: Record<string, number>, now: Record<string, number>): void {
  const keys = new Set([...Object.keys(loaded), ...Object.keys(now)]);
  for (const k of keys) {
    const delta = (now[k] ?? 0) - (loaded[k] ?? 0);
    if (delta !== 0) base[k] = (base[k] ?? 0) + delta;
  }
}

function asLog(raw: unknown): WritingLogData {
  const log = Object.assign(emptyLog(), isPlainObject(raw) ? (raw as Partial<WritingLogData>) : {});
  return JSON.parse(JSON.stringify(log)) as WritingLogData;
}

function mergeLog(fileRaw: unknown, loaded: WritingLogData, now: WritingLogData): WritingLogData {
  const out = asLog(fileRaw);
  addDeltas(out.daily, loaded.daily, now.daily);

  const loadedBy = loaded.dailyBy ?? {};
  const nowBy = now.dailyBy ?? {};
  for (const day of new Set([...Object.keys(loadedBy), ...Object.keys(nowBy)])) {
    const before = (loadedBy[day] ?? {}) as Record<string, number>;
    const after = (nowBy[day] ?? {}) as Record<string, number>;
    if (same(before, after)) continue;
    out.dailyBy ??= {};
    const target = (out.dailyBy[day] ??= {}) as Record<string, number>;
    addDeltas(target, before, after);
  }

  // A baseline is "this file's word count as last seen". One this session
  // observed is fresher than either copy; the rest come from the file.
  applyChangedKeys(out.baselines, loaded.baselines, now.baselines);

  // Sprints only ever append (most recent last).
  const added = now.sprints.slice(Math.min(loaded.sprints.length, now.sprints.length));
  out.sprints = [...out.sprints, ...added];

  out.mood ??= {};
  applyChangedKeys(out.mood, loaded.mood ?? {}, now.mood ?? {});
  return out;
}

/**
 * Three-way ideas merge: the file's list, minus ideas this side removed since
 * `loaded`, with ideas this side added or edited since then. Ideas only the
 * file changed stand as the file has them. Also used when another device's
 * data.json arrives (#15): `loaded` is then the list as last synced.
 */
export function mergeIdeas(fileRaw: unknown, loaded: Idea[], now: Idea[]): Idea[] {
  const file = Array.isArray(fileRaw) ? (JSON.parse(JSON.stringify(fileRaw)) as Idea[]) : [];
  const loadedById = new Map(loaded.map((i) => [i.id, i]));
  const nowIds = new Set(now.map((i) => i.id));
  // Removed this session → removed from the file's list too.
  let out = file.filter((i) => !(loadedById.has(i.id) && !nowIds.has(i.id)));
  for (const idea of now) {
    const before = loadedById.get(idea.id);
    if (before && same(before, idea)) continue; // untouched: the file's copy stands
    const at = out.findIndex((i) => i.id === idea.id);
    if (at >= 0) out[at] = idea; // edited this session
    else out = [...out, idea]; // captured this session
  }
  return out;
}

/**
 * The real data.json (`file`, already judged usable) with this session's
 * changes on top. `loaded` is the state as the backup was loaded; `now` is the
 * state in memory. Neither input is mutated.
 */
export function mergeRecoveredSession(
  file: { settings: Record<string, unknown> } & Record<string, unknown>,
  loaded: PersistedState,
  now: PersistedState
): PersistedState {
  const settings = JSON.parse(JSON.stringify(file.settings)) as Record<string, unknown>;
  applyChangedKeys(settings, loaded.settings, now.settings);
  const fileProject = typeof file["activeProject"] === "string" ? file["activeProject"] : null;
  return {
    settings,
    writingLog: mergeLog(file["writingLog"], loaded.writingLog, now.writingLog),
    ideas: mergeIdeas(file["ideas"], loaded.ideas, now.ideas),
    activeProject: now.activeProject !== loaded.activeProject ? now.activeProject : fileProject,
  };
}
