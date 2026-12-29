/**
 * Renamed Codex entries and the scenes that name them as POV (#110).
 *
 * A scene's `pov` is free text on purpose (it can be "Omniscient" or "First
 * person"), so Obsidian, which updates links when a note is renamed, leaves it
 * alone. These are the rules for finding the scenes left with the old name and
 * the write that updates them; `pov-rename-offer.ts` asks first.
 */

import { App, TFile } from "obsidian";
import { BulkWriteDeps, BulkWriteResult, writeFrontmatterBulk } from "../lib/bulk-frontmatter";
import type { Project } from "../projects/types";
import { readSceneMeta } from "../scenes/scene-meta";
import { isEntityVisible, scopeContextForProject } from "./codex-scope";
import { getCodexEntities } from "./codex-store";
import type { CodexEntity } from "./types";

const key = (name: string): string => name.trim().toLowerCase();

/** `raw` is one of the entry's old names (whole value, ignoring case) and not
 *  already its new one. A link never matches: Obsidian updates those itself. */
export function povNeedsRename(raw: unknown, oldNames: readonly string[], newName: string): boolean {
  // YAML reads a name like 7 as a number.
  const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  if (!text || text === newName) return false;
  return oldNames.some((name) => key(name) === key(text));
}

/**
 * The scenes whose POV still has one of `entity`'s old names: every draft of
 * every book that can see the entry, archived scenes included. A book where
 * ANOTHER visible entry goes by that name is skipped, since its scenes mean
 * that one.
 */
export function scenesWithOldPov(
  app: App,
  projects: Project[],
  entity: CodexEntity,
  oldNames: readonly string[]
): TFile[] {
  const others = getCodexEntities(app).filter(
    (e) => e.path !== entity.path && oldNames.some((name) => key(name) === key(e.name))
  );
  const files = new Map<string, TFile>();
  for (const project of projects) {
    const ctx = scopeContextForProject(project, projects);
    if (!isEntityVisible(entity, ctx)) continue;
    const taken = new Set(others.filter((e) => isEntityVisible(e, ctx)).map((e) => key(e.name)));
    const names = oldNames.filter((name) => !taken.has(key(name)));
    if (names.length === 0) continue;
    for (const scene of project.scenes) {
      if (!scene.path || files.has(scene.path)) continue;
      const file = app.vault.getAbstractFileByPath(scene.path);
      if (!(file instanceof TFile)) continue;
      if (povNeedsRename(readSceneMeta(app, file).pov, names, entity.name)) files.set(scene.path, file);
    }
  }
  return [...files.values()];
}

/** Put the new name on `files`; each note is checked again as it's written. */
export function renamePov(
  deps: BulkWriteDeps,
  files: readonly TFile[],
  oldNames: readonly string[],
  newName: string,
  onProgress?: (done: number, total: number) => void
): Promise<BulkWriteResult> {
  return writeFrontmatterBulk(
    deps,
    files,
    (fm) =>
      povNeedsRename(fm["pov"], oldNames, newName)
        ? (current) => {
            if (povNeedsRename(current["pov"], oldNames, newName)) current["pov"] = newName;
          }
        : null,
    onProgress
  );
}
