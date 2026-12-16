/**
 * Posting state on a scene note (serial-works plan D3, D4). Pure, no Obsidian
 * import; the I/O is `posted-io.ts`.
 *
 * `posted: YYYY-MM-DD` is the public release date, a flat key so Obsidian's
 * Properties panel and Bases can show and filter it. `postedHash` is the
 * fingerprint of the body at the last post (or "Mark as updated"), so the
 * Release list can say "Edited since posting". Frontmatter is never part of
 * the fingerprint: posting itself, and plugins that stamp `updated` on every
 * change (#88), must not trip it.
 *
 * Posting is per release unit (a chapter run, or a scene with no chapter), so
 * the menu actions work out which scenes a unit or a range covers here.
 */

import { normalizeDate } from "../lib/date-key";
import { fingerprint } from "../lib/fingerprint";
import { toLf } from "../lib/line-endings";
import type { ReleaseUnit } from "./units";

export const POSTED_KEY = "posted";
export const POSTED_HASH_KEY = "postedHash";

export interface PostedMeta {
  /** The release date, or null when not posted (absent or not a date). */
  posted: string | null;
  /** The body fingerprint stored at posting, or null. */
  postedHash: string | null;
}

/** Posting state from a scene's frontmatter (cache or `processFrontMatter`). */
export function readPosted(fm: Record<string, unknown> | null | undefined): PostedMeta {
  const hash = fm?.[POSTED_HASH_KEY];
  return {
    posted: normalizeDate(fm?.[POSTED_KEY]),
    postedHash: typeof hash === "string" && hash ? hash : null,
  };
}

/**
 * The fingerprint of a body as posted. Leading and trailing whitespace is
 * dropped: an editor or linter adding a final newline, or a blank line after
 * the frontmatter, changes nothing readers see.
 */
export function postedFingerprint(body: string): string {
  return fingerprint(toLf(body).trim());
}

/** Has the body changed since it was posted? False when not posted, or posted with no hash to compare. */
export function editedSincePosting(meta: PostedMeta, body: string): boolean {
  if (!meta.posted || !meta.postedHash) return false;
  return postedFingerprint(body) !== meta.postedHash;
}

export type PostedOp =
  /** Post on `date`. A scene already posted keeps its date; a missing hash is filled. */
  | { kind: "post"; date: string; hash: string }
  /** Remove the posting state. */
  | { kind: "unpost" }
  /** The posted text was replaced on the site: new hash, same date. No-op when not posted. */
  | { kind: "update"; hash: string };

/**
 * Apply `op` to a frontmatter record in place (inside `processFrontMatter`, so
 * against the CURRENT state, never a snapshot; gotcha 10). Every other key is
 * left alone. Returns whether anything changed.
 */
export function applyPostedOp(fm: Record<string, unknown>, op: PostedOp): boolean {
  const cur = readPosted(fm);
  switch (op.kind) {
    case "post": {
      if (cur.posted) {
        if (cur.postedHash) return false;
        fm[POSTED_HASH_KEY] = op.hash;
        return true;
      }
      fm[POSTED_KEY] = op.date;
      fm[POSTED_HASH_KEY] = op.hash;
      return true;
    }
    case "unpost": {
      const had = POSTED_KEY in fm || POSTED_HASH_KEY in fm;
      delete fm[POSTED_KEY];
      delete fm[POSTED_HASH_KEY];
      return had;
    }
    case "update": {
      if (!cur.posted || cur.postedHash === op.hash) return false;
      fm[POSTED_HASH_KEY] = op.hash;
      return true;
    }
  }
}

/**
 * Would `op` change a scene with this frontmatter (the metadata cache's copy)?
 * Lets the writer skip a file instead of rewriting it for nothing (an mtime
 * bump is a sync upload and a git diff). Same answers as `applyPostedOp`.
 */
export function postedOpChanges(fm: Record<string, unknown> | null | undefined, op: PostedOp): boolean {
  const meta = readPosted(fm);
  switch (op.kind) {
    case "post":
      return !meta.posted || !meta.postedHash;
    case "unpost":
      // A `posted` that isn't a date still gets cleared.
      return !!fm && (POSTED_KEY in fm || POSTED_HASH_KEY in fm);
    case "update":
      return !!meta.posted && meta.postedHash !== op.hash;
  }
}

/** What the scene menu offers for the scene at manuscript index `index`. */
export interface ReleaseMenuState {
  /** The release unit holding the scene. */
  unit: ReleaseUnit;
  /** Every counted scene of the unit is posted. */
  unitPosted: boolean;
  /** At least one counted scene of the unit is posted. */
  unitAnyPosted: boolean;
  /** "Mark everything up to here": the unposted scenes (manuscript indices) of units 1…this one. */
  throughUnposted: number[];
  /** How many units that range would change. */
  throughUnits: number;
}

/**
 * The menu state for one scene, or null when it's in no unit (an archived
 * scene, or one not in the manuscript): those get no posting actions.
 */
export function releaseMenuState(
  units: readonly ReleaseUnit[],
  postedAt: (index: number) => string | null,
  index: number
): ReleaseMenuState | null {
  const at = units.findIndex((u) => u.indices.includes(index));
  if (at < 0) return null;
  const unit = units[at];
  const posted = unit.indices.map((i) => !!postedAt(i));
  const throughUnposted: number[] = [];
  let throughUnits = 0;
  for (const u of units.slice(0, at + 1)) {
    const open = u.indices.filter((i) => !postedAt(i));
    if (open.length === 0) continue;
    throughUnits++;
    throughUnposted.push(...open);
  }
  return {
    unit,
    unitPosted: posted.every(Boolean),
    unitAnyPosted: posted.some(Boolean),
    throughUnposted,
    throughUnits,
  };
}
