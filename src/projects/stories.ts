/**
 * Story grouping — the runtime view that turns the store's flat project list into
 * "stories with drafts".
 *
 * A *story* is the set of index notes sharing one `longform.title`; each member is
 * a *draft*, distinguished by its `draftTitle` (Longform's native multi-draft
 * model — see {@link ../projects/draft-serialization}). Grouping is derived here,
 * not persisted: there is no new frontmatter key, only the existing `title` +
 * `draftTitle` pair. Pure (no Obsidian deps) so it's unit-testable.
 */

import { t } from "../i18n";
import { Project } from "./types";

export interface Story {
  /** The shared `longform.title` that identifies this story. */
  title: string;
  /** Drafts of the story, in store order (which is title-sorted, then file order). */
  drafts: Project[];
}

/**
 * Group a flat project list into stories by shared `draft.title`, preserving the
 * incoming order within each group and ordering stories by first appearance.
 */
export function groupIntoStories(projects: Project[]): Story[] {
  const byTitle = new Map<string, Story>();
  for (const p of projects) {
    const title = p.draft.title;
    const existing = byTitle.get(title);
    if (existing) existing.drafts.push(p);
    else byTitle.set(title, { title, drafts: [p] });
  }
  return [...byTitle.values()];
}

/**
 * Human label for a draft within its story. Uses the authored `draftTitle` when
 * set; otherwise falls back to a positional `"Draft N"` so unnamed drafts are
 * still distinguishable in a switcher.
 */
export function draftLabel(project: Project, indexInStory: number): string {
  const dt = project.draft.draftTitle;
  if (dt && dt.trim()) return dt.trim();
  return t("project.draft.positional", { number: indexInStory + 1 });
}

/** The story owning the active draft (by index path), or null if none matches. */
export function storyOf(stories: Story[], activePath: string | null): Story | null {
  if (!activePath) return null;
  return stories.find((s) => s.drafts.some((d) => d.vaultPath === activePath)) ?? null;
}

/** A project's folder = dirname of its index path ("" for vault root). */
export function projectFolder(p: Project): string {
  const i = p.vaultPath.lastIndexOf("/");
  return i === -1 ? "" : p.vaultPath.slice(0, i);
}

/** True if folder `a` is an ancestor of (or equal to) folder `b`. NOTE: the
 * vault root ("") is an ancestor of everything — guard callers that must not
 * match the whole vault. */
export function isAncestorFolder(a: string, b: string): boolean {
  return a === "" || a === b || b.startsWith(`${a}/`);
}

/**
 * Order two index paths folder by folder, ignoring `.md`, by plain code units —
 * the same on every device and in every language (`localeCompare` isn't). A
 * name sorts before any longer name that starts with it, so an index sorts
 * before every copy a sync tool or file manager names after it: `Index` before
 * `Index 2` (iCloud), `Index (Conflicted copy …)`, `Index.sync-conflict-…`
 * (Syncthing) or `Index - Copy` — whatever the tool's naming, which no rule
 * here has to guess (#25 #31).
 */
export function compareIndexPaths(a: string, b: string): number {
  const sa = a.replace(/\.md$/i, "").split("/");
  const sb = b.replace(/\.md$/i, "").split("/");
  for (let i = 0; i < Math.min(sa.length, sb.length); i++) {
    if (sa[i] !== sb[i]) return sa[i] < sb[i] ? -1 : 1;
  }
  return sa.length - sb.length;
}

/**
 * A story's *base draft* — the single source of truth for story-level metadata
 * (cover, overview, goals) that every draft should share. New drafts are copied
 * into a `Drafts/` subfolder of their source, so the original draft's folder is
 * an ancestor of every sibling; that draft is the base. Ties (several indexes in
 * that folder: a sync conflict copy beside the index) and stories where no
 * folder holds all the others (drafts moved apart, Longform's sibling draft
 * folders) go to the first by {@link compareIndexPaths}: never to whichever
 * note the vault happened to list first, which changes between restarts and
 * devices (#31), and never to a copy named after the index (#25).
 */
export function baseDraft(story: Story): Project {
  const ranked = [...story.drafts].sort((a, b) => compareIndexPaths(a.vaultPath, b.vaultPath));
  for (const cand of ranked) {
    const cf = projectFolder(cand);
    if (story.drafts.every((d) => isAncestorFolder(cf, projectFolder(d)))) return cand;
  }
  return ranked[0];
}

/** The base draft of the story containing `project` (or `project` itself if ungrouped). */
export function baseDraftFor(projects: Project[], project: Project): Project {
  const story = groupIntoStories(projects).find((s) =>
    s.drafts.some((d) => d.vaultPath === project.vaultPath)
  );
  return story ? baseDraft(story) : project;
}

/** A draft with its place in the story's own order and when it was made, in ms. */
export interface DatedDraft {
  project: Project;
  storyIndex: number;
  /** Null when unknown: no stamp, an unreadable one, or a false one. */
  created: number | null;
}

/** How soon after its copy 1.4.0 to 1.36.0 stamped the original: the time it
 *  took to copy the scenes, with room for a long book on a slow phone. */
const LATE_STAMP_MS = 10 * 60_000;

/** Did New draft make this one? Its index is `<Title> — <name>.md` in a folder
 *  `<name>` (see `planDraftCopy`), and neither renaming the draft nor the
 *  project changes that. */
function madeByNewDraft(p: Project): boolean {
  const folder = projectFolder(p).split("/").pop();
  return !!folder && p.vaultPath.endsWith(` — ${folder}.md`);
}

/**
 * A story's drafts, oldest first, so the first is the one the others can be
 * measured against. An unknown date sorts as oldest: New draft has always
 * stamped its copies, so what has no stamp was there before them. Among those,
 * the base draft leads and the rest go by path, never by listing order.
 *
 * 1.4.0 to 1.36.0 also stamped the ORIGINAL on the first split, once its scenes were
 * copied: a few seconds later than the copy, so the copy passed for the first
 * draft (#115). Such a stamp is read as unknown; the notes are left alone.
 */
export function draftsOldestFirst(story: Story): DatedDraft[] {
  const stamps = story.drafts.map((p) => {
    const ms = new Date(p.inkswell?.draftCreated ?? "").getTime();
    return Number.isNaN(ms) ? null : ms;
  });
  const stampedLate = (p: Project, ms: number) =>
    !madeByNewDraft(p) && stamps.some((o) => o !== null && o < ms && ms - o <= LATE_STAMP_MS);
  const base = baseDraft(story);
  return story.drafts
    .map((project, storyIndex) => {
      const ms = stamps[storyIndex];
      return { project, storyIndex, created: ms !== null && stampedLate(project, ms) ? null : ms };
    })
    .sort((a, b) => {
      if (a.created !== b.created) return (a.created ?? -Infinity) - (b.created ?? -Infinity);
      if (a.project === base) return -1;
      if (b.project === base) return 1;
      return compareIndexPaths(a.project.vaultPath, b.project.vaultPath);
    });
}

/** All drafts of the story containing `project` (or just `project` if ungrouped). */
export function storyDrafts(project: Project, allProjects: Project[]): Project[] {
  const story = groupIntoStories(allProjects).find((s) =>
    s.drafts.some((d) => d.vaultPath === project.vaultPath)
  );
  return story ? story.drafts : [project];
}

/** This draft's own `inkswell.archived` flag (strict `true`; anything else is live). */
export function projectArchived(project: Project): boolean {
  return project.inkswell?.archived === true;
}

/**
 * Is the story containing `project` archived (out of sight on Home and in the
 * picker)? Story-level, read off the BASE draft — a byte-copied sibling's stale
 * flag never wins, matching series/overview/goals.
 */
export function storyArchived(projects: Project[], project: Project): boolean {
  return projectArchived(baseDraftFor(projects, project));
}

/** Titles of every archived story — one grouping pass for list surfaces. */
export function archivedStoryTitles(projects: Project[]): Set<string> {
  return new Set(
    groupIntoStories(projects)
      .filter((s) => projectArchived(baseDraft(s)))
      .map((s) => s.title)
  );
}

/**
 * ONE draft per story: the active draft when that story is active, else the
 * base. The dedup rule for anything that would otherwise process a story once
 * per draft — the Home project list, the codex "Appears in" scan, series-wide
 * search — where every draft's scenes share titles and (deliberately) content.
 */
export function representativeDrafts(projects: Project[], activePath: string | null): Project[] {
  return groupIntoStories(projects).map(
    (s) => s.drafts.find((d) => d.vaultPath === activePath) ?? baseDraft(s)
  );
}
