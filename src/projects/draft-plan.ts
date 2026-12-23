/**
 * Pure planning for "create a new draft" (a full copy of an existing draft).
 *
 * This computes the target layout — folders to create, file copies to make, and
 * the cloned {@link Draft} to persist — WITHOUT touching the vault, so it's
 * unit-testable. The Obsidian I/O that executes the plan lives beside it in
 * {@link ./draft-actions} (the pure/wrapper split the codebase enforces).
 *
 * A new draft lives at `<storyFolder>/Drafts/<name>/` — where `<storyFolder>`
 * is the STORY's base-draft folder, so every draft lands in one flat `Drafts/`
 * regardless of which draft it was copied from (copying from a copy must not
 * nest `Drafts/A/Drafts/B/…`). It gets its own index note (`<Title> — <name>.md`,
 * a unique basename — the store groups drafts by the frontmatter `title`, never
 * the filename) and a `Scenes/` subfolder. Scene files keep their
 * titles/basenames, so the index's `scenes` list and any title-keyed Inkswell
 * data (revision log, beat assignments) still resolve in the copy.
 *
 * {@link planDraftDelete} is the matching plan for "delete draft": which scene
 * files go to trash and which another project still needs.
 */

import { normKey, pathKey, projectKey, projectName } from "../codex/codex-scope";
import { joinPath, parentFolder, sanitizeSegment as sanitize } from "../settings/folders";
import { baseDraft, storyDrafts } from "./stories";
import { Draft, Project } from "./types";

/** Scene folder (relative to the new index note) that copied scenes land in. */
const DRAFT_SCENE_FOLDER = "Scenes";

export interface DraftCopyPlan {
  /** Source index note to copy (carries frontmatter + body, incl. `inkswell`). */
  indexFrom: string;
  /** New index note path. */
  indexPath: string;
  /** Folders that must exist before the copies run. */
  folders: string[];
  /** Scene-file copies (multi-scene only); empty for single-format drafts. */
  sceneCopies: { from: string; to: string }[];
  /** The cloned draft to write to the new index's `longform` frontmatter. */
  newDraft: Draft;
  /**
   * Name to give the *original* draft's `draftTitle` when it was previously unset
   * (the lone original being split), so both drafts read as named in the switcher.
   * Null when the original already has a `draftTitle`.
   */
  renameOriginalTo: string | null;
}

/**
 * Build the plan for copying `source` into a new draft named `newName`.
 * `anchor` is the story's base draft — CONTENT comes from `source` (the draft
 * being copied), PLACEMENT from the anchor's folder, so sibling drafts never
 * nest inside each other. `originalName` is applied to the original draft only
 * when it has no `draftTitle`.
 */
export function planDraftCopy(
  source: Project,
  anchor: Project,
  newName: string,
  originalName: string
): DraftCopyPlan {
  const storyFolder = parentFolder(anchor.vaultPath);
  const draftFolder = joinPath(storyFolder, "Drafts", sanitize(newName));
  const indexPath = joinPath(draftFolder, `${sanitize(`${source.draft.title} — ${newName}`)}.md`);

  const renameOriginalTo = source.draft.draftTitle == null ? originalName.trim() : null;

  if (source.draft.format === "single") {
    return {
      indexFrom: source.vaultPath,
      indexPath,
      folders: [draftFolder],
      sceneCopies: [],
      newDraft: { ...source.draft, draftTitle: newName.trim(), titleInFrontmatter: true },
      renameOriginalTo,
    };
  }

  const sceneFolderPath = joinPath(draftFolder, DRAFT_SCENE_FOLDER);
  const sceneCopies = source.scenes
    .filter((s): s is typeof s & { path: string } => s.path != null)
    .map((s) => ({ from: s.path, to: joinPath(sceneFolderPath, `${s.title}.md`) }));

  return {
    indexFrom: source.vaultPath,
    indexPath,
    folders: [draftFolder, sceneFolderPath],
    sceneCopies,
    newDraft: {
      ...source.draft,
      draftTitle: newName.trim(),
      titleInFrontmatter: true,
      sceneFolder: DRAFT_SCENE_FOLDER,
    },
    renameOriginalTo,
  };
}

/** What deleting a draft trashes, and which of its scene files it must leave. */
export interface DraftDeletePlan {
  /** Scene files no other project resolves to — trashed with the index note. */
  trash: string[];
  /** Scene files another project also resolves to — left where they are. */
  kept: string[];
}

/**
 * Split `project`'s scene files into those only it uses and those another
 * project in `all` also resolves to. Drafts made by {@link planDraftCopy} never
 * share files, but a sync conflict copy of an index note (or a hand-copied one)
 * points at the very same scene folder (#69) — deleting that "draft" must not
 * take the real book's scenes with it.
 */
export function planDraftDelete(project: Project, all: readonly Project[]): DraftDeletePlan {
  const inUse = new Set<string>();
  for (const p of all) {
    if (p.vaultPath === project.vaultPath) continue;
    inUse.add(p.vaultPath);
    for (const s of p.scenes) if (s.path) inUse.add(s.path);
  }
  const trash: string[] = [];
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const s of project.scenes) {
    if (!s.path || seen.has(s.path)) continue;
    seen.add(s.path);
    (inUse.has(s.path) ? kept : trash).push(s.path);
  }
  return { trash, kept };
}

/**
 * The `inkswell` keys that describe the BOOK, read off the base draft (SCHEMA
 * §C "Story-level"). A sibling draft holds only a stale byte-copy of them.
 */
export const STORY_LEVEL_KEYS = ["overview", "goals", "publishing", "series", "archived", "form", "serial"] as const;

/** What deleting a story's base draft hands to the draft that takes over (#30). */
export interface BaseHandover {
  /** The draft that becomes the base once the deleted one is gone. */
  heir: Project;
  /** Codex book keys (scope, pins) naming the deleted base → the heir's key. */
  bookKeys: Map<string, string>;
}

/**
 * When `project` is its story's base draft and other drafts remain, plan the
 * hand-over: which draft becomes the base, and how codex entries scoped to the
 * book by the deleted index's name are re-keyed so they stay with the book.
 * Null for any other draft (deleting it changes nothing story-level).
 *
 * The bare-basename key moves only when no remaining index answers to that
 * name: with Longform's `Draft 1/Index.md` + `Draft 2/Index.md`, `[[Index]]`
 * still names the heir, and a key another story shares is never taken from it.
 */
export function planBaseHandover(project: Project, all: readonly Project[]): BaseHandover | null {
  const drafts = storyDrafts(project, [...all]);
  if (drafts.length < 2) return null;
  const title = project.draft.title;
  if (baseDraft({ title, drafts }).vaultPath !== project.vaultPath) return null;
  const heir = baseDraft({ title, drafts: drafts.filter((d) => d.vaultPath !== project.vaultPath) });
  const remaining = all.filter((p) => p.vaultPath !== project.vaultPath);
  const to = projectKey(heir, remaining);
  const bookKeys = new Map<string, string>([[pathKey(project), to]]);
  const name = normKey(projectName(project));
  if (!remaining.some((p) => normKey(projectName(p)) === name)) bookKeys.set(projectName(project), to);
  return { heir, bookKeys };
}
