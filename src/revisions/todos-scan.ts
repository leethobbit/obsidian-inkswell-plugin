/**
 * Shared to-do scan: read each scene's body and collect its inline markers
 * (`[TODO:]`, `[RESEARCH:]`, … and the writer's own, per the effective
 * `markers` set) via the pure `findGaps` scanner. Frontmatter is stripped first
 * so token offsets/line numbers match the Write editor's document (its doc is
 * the body sans frontmatter).
 *
 * Used by both Revise → Revision log and the Write → Revision sidebar, so the
 * project-wide scan lives in one place.
 */

import { App, TFile } from "obsidian";
import { DEFAULT_MARKERS, GapHit, MarkerSet, findGaps } from "../lib/placeholders";
import { stripFrontmatter } from "../lib/frontmatter";
import { toLf } from "../lib/line-endings";
import { TodoScanCache, fileStamp } from "./todo-scan-cache";

export interface SceneTodos {
  title: string;
  path: string;
  todos: GapHit[];
}

/**
 * Scan the given scenes for inline markers, returning only scenes that have any.
 * With a `cache`, a scene whose file is unchanged since its last scan isn't
 * read again (`todo-scan-cache.ts`).
 */
export async function scanProjectTodos(
  app: App,
  scenes: { title: string; path: string | null }[],
  markers: MarkerSet = DEFAULT_MARKERS,
  cache?: TodoScanCache
): Promise<SceneTodos[]> {
  cache?.begin(markers);
  const seen = new Set<string>();
  const groups: SceneTodos[] = [];
  for (const scene of scenes) {
    if (!scene.path) continue;
    const file = app.vault.getAbstractFileByPath(scene.path);
    if (!(file instanceof TFile)) continue;
    seen.add(file.path);
    // Stamped before the read: a file that changes meanwhile is scanned again next time.
    const stamp = fileStamp(file.stat);
    let todos = cache?.get(file.path, stamp);
    if (!todos) {
      // "\n" endings, like the Write editor's document: a scene saved with "\r\n"
      // would otherwise give offsets one off per line, and a jump would land early.
      const body = toLf(stripFrontmatter(await app.vault.cachedRead(file)));
      todos = findGaps(body, markers);
      cache?.set(file.path, stamp, todos);
    }
    if (todos.length) groups.push({ title: scene.title, path: scene.path, todos });
  }
  cache?.retain(seen);
  return groups;
}
