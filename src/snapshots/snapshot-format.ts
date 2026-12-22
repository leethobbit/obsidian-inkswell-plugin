/**
 * Scene snapshots: the on-disk format. Pure (no Obsidian), so the round trip is
 * unit-tested. Plan: docs/plans/2026-12-scene-snapshots.md; keys in SCHEMA.md.
 *
 * A snapshot is an ordinary note in the book's `Snapshots/` folder:
 *
 *   ---
 *   snapshotOf: "[[Scene]]"
 *   snapshotTaken: "2026-12-22T14:30"
 *   snapshotLabel: "Before the big cut"
 *   snapshotWords: 3120
 *   ---
 *   ````inkswell-snapshot
 *   …the scene's body, byte for byte…
 *   ````
 *
 * The prose sits in a fenced block so Obsidian doesn't index its links and
 * tags: a snapshot adds no backlinks to Codex entries and nothing to the tag
 * pane. The frontmatter link is the only link, kept current on rename. Identity
 * is the frontmatter, never the folder or file name.
 */

import { sanitizeSegment } from "../settings/folders";

export const SNAPSHOT_FOLDER = "Snapshots";
export const SNAPSHOT_LANG = "inkswell-snapshot";

export interface SnapshotMeta {
  /** The scene, as a wikilink: `[[Scene]]`. */
  of: string;
  /** Local time it was taken, `YYYY-MM-DDTHH:mm`. */
  taken: string;
  label?: string;
  words: number;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** `YYYY-MM-DDTHH:mm` in local time. */
export function snapshotStamp(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * The snapshot's file name without extension: `<Scene> 2026-12-22 1430`, with
 * ` 2`, ` 3` … appended while `taken(name)` says the name is in use.
 */
export function snapshotBasename(sceneName: string, now: Date, taken: (name: string) => boolean): string {
  const scene = sanitizeSegment(sceneName) || "Scene";
  const base = `${scene} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken(name)) return name;
  }
}

/** A fence one longer than the longest backtick run in `body` (at least 4). */
function fenceFor(body: string): string {
  let longest = 0;
  for (const m of body.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(4, longest + 1));
}

/** JSON strings are valid YAML double-quoted scalars, whatever they contain. */
const yamlString = (s: string): string => JSON.stringify(s);

/**
 * The whole snapshot note. One "\n" always goes before the closing fence and is
 * taken off again by {@link parseSnapshotBody}, so a body with or without a
 * trailing newline comes back identical. The body keeps its own line endings.
 */
export function serializeSnapshot(meta: SnapshotMeta, body: string): string {
  const lines = [
    "---",
    `snapshotOf: ${yamlString(meta.of)}`,
    `snapshotTaken: ${yamlString(meta.taken)}`,
  ];
  const label = meta.label?.trim();
  if (label) lines.push(`snapshotLabel: ${yamlString(label)}`);
  lines.push(`snapshotWords: ${Math.max(0, Math.round(meta.words))}`, "---");
  const fence = fenceFor(body);
  return `${lines.join("\n")}\n${fence}${SNAPSHOT_LANG}\n${body}\n${fence}\n`;
}

/**
 * The scene body stored in a snapshot note's text, or null when the text holds
 * no snapshot block (a foreign note in the folder, or one edited beyond repair).
 */
export function parseSnapshotBody(text: string): string | null {
  const open = new RegExp(`^(\`{3,})${SNAPSHOT_LANG}[ \\t]*\\r?\\n`, "m").exec(text);
  if (!open) return null;
  const fence = open[1];
  const start = open.index + open[0].length;
  // The closing fence: the same backticks alone on a line. Searched from the
  // END, so a shorter backtick run inside the prose can never end the block.
  const close = text.lastIndexOf(`\n${fence}`);
  if (close < start - 1) return null;
  const after = text.slice(close + 1 + fence.length);
  if (!/^[ \t]*(\r?\n|$)/.test(after)) return null;
  let body = text.slice(start, close);
  // Undo the one newline serializeSnapshot adds before the fence.
  if (body.endsWith("\r")) body = body.slice(0, -1);
  return body;
}

/**
 * A snapshot's metadata from its parsed frontmatter, or null when it isn't a
 * snapshot (no `snapshotOf`). Hand-edited values are tolerated: a missing word
 * count reads as 0, a missing date as "".
 */
export function readSnapshotMeta(fm: Record<string, unknown> | undefined | null): SnapshotMeta | null {
  if (!fm) return null;
  const of = fm.snapshotOf;
  if (typeof of !== "string" || !of.trim()) return null;
  const taken = typeof fm.snapshotTaken === "string" ? fm.snapshotTaken : "";
  const label = typeof fm.snapshotLabel === "string" && fm.snapshotLabel.trim() ? fm.snapshotLabel.trim() : undefined;
  const words = typeof fm.snapshotWords === "number" && Number.isFinite(fm.snapshotWords) ? fm.snapshotWords : 0;
  return { of: of.trim(), taken, ...(label ? { label } : {}), words };
}

/** The link path inside `[[Path|alias]]` (or a bare `Path`), without heading or block. */
export function linkPathOfSnapshot(of: string): string {
  const inner = of.replace(/^\[\[/, "").replace(/\]\]$/, "");
  return inner.split("|")[0].split("#")[0].trim();
}

/** Newest first; equal stamps keep their given order. */
export function sortNewestFirst<T extends { meta: SnapshotMeta }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a.meta.taken < b.meta.taken ? 1 : a.meta.taken > b.meta.taken ? -1 : 0));
}
