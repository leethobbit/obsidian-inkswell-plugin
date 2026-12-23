/**
 * The project's planning note — a normal markdown note (`<Project> — Plan.md`,
 * sibling of the index note) that holds the long-form planning prose the Overview
 * tab edits: synopsis, plot groundwork, and a light 3-act sketch.
 *
 * It is NEVER the Longform index and carries NO `longform` key, so the project
 * store won't mis-detect it. Because we own this file outright, section writes do a
 * full-body read/replace/write — safe here in a way it would never be on the index.
 */

import { App, TFile, TFolder, normalizePath } from "obsidian";
import { trackWrite } from "../lib/pending-writes";
import { mergeText } from "../lib/text-merge";
import { Project } from "../projects/types";
import { sanitizeSegment } from "../settings/folders";
import type { StoryForm } from "../serial/form";

/** Ordered H2 sections the Overview panel manages for a novel. Heading text is the key. */
export const PLAN_SECTIONS = [
  "Synopsis",
  "Plot groundwork",
  "Act I",
  "Act II",
  "Act III",
] as const;

/**
 * A serial's sections: an open-ended story has no Act III in sight. The novel
 * sections a serial doesn't show stay in the note untouched (form only gates
 * rendering), so switching back to a novel shows them again.
 */
export const SERIAL_PLAN_SECTIONS = ["Synopsis", "Plot groundwork", "Endgame", "Arc ideas"] as const;

export type PlanSection = (typeof PLAN_SECTIONS)[number] | (typeof SERIAL_PLAN_SECTIONS)[number];

/** The sections shown (and seeded into a new note) for a story's form. */
export function planSectionsFor(form: StoryForm): readonly PlanSection[] {
  return form === "serial" ? SERIAL_PLAN_SECTIONS : PLAN_SECTIONS;
}

/** Every section the Overview knows, in reading order. */
const ALL_PLAN_SECTIONS: readonly PlanSection[] = [
  "Synopsis",
  "Plot groundwork",
  "Act I",
  "Act II",
  "Act III",
  "Endgame",
  "Arc ideas",
];

/**
 * The sections to show for a story: its form's own, then every other known
 * section that already holds text in the note. Changing a story's form (or a
 * serial planned before serials had their own sections) never hides what the
 * writer already wrote.
 */
export function shownPlanSections(form: StoryForm, source: string | null): PlanSection[] {
  const own = planSectionsFor(form);
  const extra = source
    ? ALL_PLAN_SECTIONS.filter((h) => !own.includes(h) && readSection(source, h) !== "")
    : [];
  return [...own, ...extra];
}

/** The planning-note file name for a story title ("<Title> — Plan.md"). */
function planFileName(title: string): string {
  return `${sanitizeSegment(title) || "Project"} — Plan.md`;
}

/** Default planning-note path: sibling of the index note, "<Title> — Plan.md". */
export function planningNotePath(project: Project): string {
  const indexBase = project.vaultPath.replace(/\.md$/i, "");
  const slash = indexBase.lastIndexOf("/");
  const folder = slash >= 0 ? indexBase.slice(0, slash) : "";
  const file = planFileName(project.draft.title);
  return normalizePath(folder ? `${folder}/${file}` : file);
}

function skeleton(sections: readonly PlanSection[]): string {
  return sections.map((h) => `## ${h}\n\n`).join("").trimEnd() + "\n";
}

/**
 * The titles of the OTHER stories whose index note sits in `folder` (any note
 * with a `longform` key whose title isn't `project`'s). Drafts of the same
 * story share its title, so they never count. Read off the metadata cache.
 */
function otherStoriesIn(app: App, folder: TFolder | null, project: Project): string[] {
  const titles: string[] = [];
  for (const child of folder?.children ?? []) {
    if (!(child instanceof TFile) || child.extension !== "md" || child.path === project.vaultPath) continue;
    const longform: unknown = app.metadataCache.getFileCache(child)?.frontmatter?.["longform"];
    if (!longform || typeof longform !== "object") continue;
    const raw = (longform as Record<string, unknown>)["title"];
    const title = typeof raw === "string" ? raw : child.basename;
    if (title !== project.draft.title) titles.push(title);
  }
  return titles;
}

/**
 * Whether `file` is another story's planning note: it carries the name another
 * story beside it would give its own note. A note named for this story is
 * always its own, so the folder is only read for a note with some other name.
 */
function ownedByOtherStory(app: App, file: TFile, project: Project): boolean {
  if (file.name === planFileName(project.draft.title)) return false;
  return otherStoriesIn(app, file.parent, project).some((title) => planFileName(title) === file.name);
}

/**
 * Locate the project's existing planning note, or `null` if none exists yet.
 *
 * The stored `inkswell.overview.planningNote` pointer is a plain path string, so
 * Obsidian does NOT rewrite it when the user renames the project folder or the
 * note in the file explorer — and a hand-edited `longform.title` changes the
 * default filename. Either leaves the pointer stale. Resolution order:
 *   1. the stored pointer, if it still resolves;
 *   2. the default sibling path for the current title;
 *   3. a lone `* — Plan.md` sibling of the index (the note from before a rename).
 * Step 3 only fires when exactly one candidate exists — never guess between two
 * — and never when another story's index shares the folder (Longform-style
 * short stories side by side): the lone note is then most likely THAT story's,
 * and adopting it saved a pointer that made every Overview edit overwrite the
 * other story's prose (data-safety #22). For the same reason a stored pointer
 * to a note named for another story beside it (left by that bug) is ignored.
 */
export function findPlanningNote(app: App, project: Project): TFile | null {
  const stored = project.inkswell?.overview?.planningNote;
  const pointed = stored && stored.trim() ? app.vault.getAbstractFileByPath(normalizePath(stored)) : null;
  if (pointed instanceof TFile && !ownedByOtherStory(app, pointed, project)) return pointed;
  const byDefault = app.vault.getAbstractFileByPath(planningNotePath(project));
  if (byDefault instanceof TFile) return byDefault;
  const indexFile = app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(indexFile instanceof TFile)) return null;
  const plans = (indexFile.parent?.children ?? []).filter(
    (c): c is TFile => c instanceof TFile && / — Plan\.md$/.test(c.name)
  );
  if (plans.length !== 1) return null;
  return otherStoriesIn(app, indexFile.parent, project).length === 0 ? plans[0] : null;
}

/**
 * Return the project's planning note, creating it (with a section skeleton) on
 * first use. Finds an existing note via `findPlanningNote`; when none exists the
 * new note goes at the default sibling path — never at a stale stored pointer,
 * whose parent folder may no longer exist.
 */
export async function ensurePlanningNote(
  app: App,
  project: Project,
  sections: readonly PlanSection[] = PLAN_SECTIONS
): Promise<TFile> {
  const existing = findPlanningNote(app, project);
  if (existing) return existing;
  return app.vault.create(planningNotePath(project), skeleton(sections));
}

/** Extract the body text under an H2 heading (between it and the next H2 / EOF). */
export function readSection(source: string, heading: string): string {
  const lines = source.split(/\r?\n/);
  const norm = (s: string) => s.trim().toLowerCase();
  const i = lines.findIndex((l) => /^##\s+/.test(l) && norm(l.replace(/^##\s+/, "")) === norm(heading));
  if (i < 0) return "";
  const body: string[] = [];
  for (let j = i + 1; j < lines.length; j++) {
    if (/^##\s+/.test(lines[j])) break;
    body.push(lines[j]);
  }
  return body.join("\n").trim();
}

/**
 * Pure transform: replace (or append) the body under an H2 heading. Other
 * sections — including ones the user added by hand — are preserved.
 */
export function replaceSection(source: string, heading: string, text: string): string {
  const lines = source.split(/\r?\n/);
  const norm = (s: string) => s.trim().toLowerCase();
  const block = text.trim();

  const start = lines.findIndex(
    (l) => /^##\s+/.test(l) && norm(l.replace(/^##\s+/, "")) === norm(heading)
  );

  if (start < 0) {
    // Section missing: append it.
    const tail = source.replace(/\s*$/, "");
    return `${tail ? tail + "\n\n" : ""}## ${heading}\n\n${block}\n`;
  }

  let end = lines.length;
  for (let j = start + 1; j < lines.length; j++) {
    if (/^##\s+/.test(lines[j])) {
      end = j;
      break;
    }
  }
  const before = lines.slice(0, start + 1);
  const after = lines.slice(end);
  const middle = block ? ["", block, ""] : [""];
  const next = [...before, ...middle, ...after].join("\n").replace(/\n{3,}/g, "\n\n");
  return next.replace(/\s*$/, "") + "\n";
}

/** What a section save left in the note. */
export interface SectionWrite {
  /** The section's text in the note now (what the Overview box should show). */
  text: string;
  /** The section had also changed elsewhere, on the same lines: both versions
   *  are in it now (theirs first) and the writer should look. */
  conflict: boolean;
}

/**
 * Pure: apply the writer's edit of one section to the note's CURRENT text.
 * `base` is the section text the edit started from (what the Overview box was
 * filled with). While the note still holds `base` the edit simply replaces it;
 * if the section changed since (another device, the note open in a tab), the
 * two are merged line by line ({@link mergeText}) instead of the edit writing
 * over what it never saw (data-safety #29/#36). Only this H2 section is
 * rewritten; `source` comes back unchanged (no write) when nothing changes.
 */
export function applySectionEdit(
  source: string,
  heading: string,
  text: string,
  base: string
): { source: string; result: SectionWrite } {
  const mine = text.trim();
  const current = readSection(source, heading);
  const merged = current === base.trim() ? { text: mine, conflict: false } : mergeText(base.trim(), mine, current);
  const section = merged.text.trim();
  if (section === current) return { source, result: { text: current, conflict: merged.conflict } };
  const next = replaceSection(source, heading, section);
  return { source: next, result: { text: readSection(next, heading), conflict: merged.conflict } };
}

/**
 * Save the writer's edit of a section ({@link applySectionEdit}) — atomically
 * via `vault.process`, so the merge reads the note as it is at write time, and
 * two sections blurring in quick succession can't race each other.
 */
export async function writeSection(
  app: App,
  file: TFile,
  heading: string,
  text: string,
  base: string
): Promise<SectionWrite> {
  let result: SectionWrite = { text: text.trim(), conflict: false };
  await trackWrite(
    app.vault.process(file, (source) => {
      const applied = applySectionEdit(source, heading, text, base);
      result = applied.result;
      return applied.source;
    })
  );
  return result;
}
