/**
 * Using a note the writer already has as a codex entry — the pure half (no
 * Obsidian import; unit-tested). The I/O half is `adopt-io.ts`.
 *
 * Codex → New and Quick Codex used to create `<codex folder>/Anna.md` even when
 * the writer already kept `People/Anna.md`: a near-empty second note, and a
 * `[[Anna]]` that could open either (Reddit, 2026-12). Membership is the
 * `codex` property, never the folder, so the existing note can simply become
 * the entry. This module decides which notes may: never a note Inkswell or
 * the book already gives a job (a scene, an index, a planning note, a compile
 * output, a template, a writing log), and never one that is already an entry.
 */

import { isAncestorFolder } from "../projects/stories";
import type { ClassifierIndex } from "../tracking/classify";

/** Frontmatter keys that mark a note Inkswell already owns or reads as something else. */
const OWNED_KEYS = ["longform", "inkswell-log", "codex-fields", "scene-fields"];

export interface AdoptCandidate {
  path: string;
  extension: string;
  frontmatter: Record<string, unknown> | undefined;
}

export interface AdoptContext {
  /** Scene / index / planning / compile-output paths of every project. */
  index: ClassifierIndex;
  /** Inkswell's template folder (`<base>/Templates`). */
  templateFolder: string;
}

const parentOf = (path: string): string => {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
};

/** Whether `note` may become a codex entry without taking another job away from it. */
export function isAdoptable(note: AdoptCandidate, ctx: AdoptContext): boolean {
  if (note.extension.toLowerCase() !== "md") return false;
  const fm = note.frontmatter ?? {};
  const codex = fm["codex"];
  if (typeof codex === "string" && codex.trim()) return false; // already an entry
  if (OWNED_KEYS.some((k) => k in fm)) return false;
  const { index } = ctx;
  if (
    index.scenePaths.has(note.path) ||
    index.indexPaths.has(note.path) ||
    index.planningPaths.has(note.path) ||
    index.compileOutputs.has(note.path)
  ) {
    return false;
  }
  const parent = parentOf(note.path);
  // A note directly in a scene folder is a scene waiting to be added (Home's
  // "Unindexed" list), not worldbuilding. Subfolders are fair game.
  if (index.sceneFolders.includes(parent)) return false;
  if (ctx.templateFolder && isAncestorFolder(ctx.templateFolder, parent)) return false;
  return true;
}

/**
 * The note a new entry called `name` would duplicate: among the adoptable notes
 * whose file name matches (case-insensitively, as most file systems do), the one
 * `[[name]]` already opens, else the first. Null when there is none.
 */
export function pickAdoptable<T extends AdoptCandidate & { basename: string }>(
  name: string,
  notes: T[],
  ctx: AdoptContext,
  linkTarget: string | null
): T | null {
  const key = name.trim().toLowerCase();
  if (!key) return null;
  const matches = notes.filter((n) => n.basename.toLowerCase() === key && isAdoptable(n, ctx));
  return matches.find((n) => n.path === linkTarget) ?? matches[0] ?? null;
}
