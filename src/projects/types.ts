/**
 * Project / draft data model.
 *
 * Mirrors Longform's `Draft` shape (stored under the `longform` frontmatter key
 * on an index note) so existing Longform projects load drop-in. Inkswell-only data
 * lives under a separate `inkswell` key — see {@link InkswellProjectData} — and is
 * NEVER nested inside `longform`.
 */

import type { CompileConfig } from "../compile/types";
import type { BeatSheet } from "../outliner/beat-templates";
import type { Plotline } from "../outliner/plotgrid";
import type { StructureGroup } from "../outliner/structure";
import type { PublishingData } from "../publishing/publishing-data";
import type { RevisionChecklistData } from "../revisions/checklist";
import type { StyleSheetData } from "../revisions/stylesheet";
import type { RevisionDecision } from "../revisions/types";
import type { SerialSettings } from "../serial/settings";
import type { Arc } from "../serial/arcs";

/** A scene with its nesting depth (0 = top level). */
export interface IndentedScene {
  title: string;
  indent: number;
}

interface CommonDraftFields {
  /** Display title of the project. */
  title: string;
  /** Whether `title` is authored in frontmatter (vs derived from filename). */
  titleInFrontmatter: boolean;
  /** Optional name distinguishing this draft from others of the same project. */
  draftTitle: string | null;
  /** Named compile workflow, or null for the default. */
  workflow: string | null;
}

export interface MultipleSceneDraft extends CommonDraftFields {
  format: "scenes";
  /** Folder (relative to the index note) holding scene files. */
  sceneFolder: string;
  /** Ordered, indented scene list. */
  scenes: IndentedScene[];
  /** Files in the scene folder Longform should ignore. */
  ignoredFiles: string[];
  /** Optional template note applied to new scenes. */
  sceneTemplate: string | null;
}

export interface SingleSceneDraft extends CommonDraftFields {
  format: "single";
}

export type Draft = MultipleSceneDraft | SingleSceneDraft;

/**
 * A project as Inkswell sees it at runtime: the parsed draft plus derived,
 * non-persisted fields. `vaultPath` and `unknownFiles` are computed, not stored.
 */
export interface Project {
  /** Vault path of the index note declaring this project. */
  vaultPath: string;
  draft: Draft;
  /**
   * Resolved scene entries for multi-scene projects: each indented scene paired
   * with the vault path it maps to (null when no matching file exists).
   */
  scenes: ResolvedScene[];
  /** Files in the scene folder not listed in `scenes` and not ignored. */
  unknownFiles: string[];
  /** Inkswell-only data attached to this project, if any. */
  inkswell: InkswellProjectData | null;
}

export interface ResolvedScene extends IndentedScene {
  /** Vault path the scene resolves to, or null if the file is missing. */
  path: string | null;
  /** The scene is archived (its own frontmatter `inactive: true`). Set by the
   *  store at refresh; absent for a live scene. Read it through
   *  {@link countedScenes}. */
  inactive?: true;
}

/**
 * Inkswell-specific per-project data, persisted under the `inkswell` frontmatter key
 * on the same index note. Grown across phases (compile config, goals, revisions).
 */
export interface ProjectGoals {
  /** Total word target for the project (e.g. 80000). */
  target?: number;
  /** Deadline (YYYY-MM-DD) for the pace calculator. */
  deadline?: string;
  /** Writing days per week (1–7) for the pace calculator. Default 7. */
  daysPerWeek?: number;
}

/**
 * Novel-level planning metadata (Plan → Overview). Short, single-line fields only
 * — long-form prose (synopsis, outline) lives in a separate planning note, never
 * in frontmatter. `planningNote` records that note's vault path once created.
 */
export interface ProjectOverview {
  logline?: string;
  theme?: string;
  genre?: string;
  audience?: string;
  /** Vault path of the project's planning note, set lazily on first prose save. */
  planningNote?: string;
  /** Vault path of the cover image. Uploads copy into the project folder; picked images are referenced in place. */
  cover?: string;
  /** Path of the cover file Inkswell itself CREATED by an upload: the only file
   *  Remove / a later upload may trash. A file's name never makes it ours. */
  coverUploaded?: string;
}

/** Series membership for a book (project). A series is the set of books sharing a `name`. */
export interface SeriesInfo {
  /** Series display name. Books with the same name form one series. */
  name: string;
  /** Position within the series (1-based). Unset books sort after numbered ones. */
  order?: number;
}

export interface InkswellProjectData {
  compile?: CompileConfig;
  goals?: ProjectGoals;
  revisions?: RevisionDecision[];
  /** Story- and Prose-level revision checklists (Revise → Audit). */
  revisionChecklist?: RevisionChecklistData;
  /** Characters whose arc is tracked in the Audit grid, stored as wikilinks (rename-safe). */
  arcTracked?: string[];
  /** Style sheet (preferred spellings/terms) for the consistency scan. */
  styleSheet?: StyleSheetData;
  /** Self-publishing checklist, metadata, launch plan & trackers. */
  publishing?: PublishingData;
  beats?: BeatSheet;
  /** Chapter config objects (per-chapter word target + planned/empty chapters). Membership derives from scene `chapter` strings; order of populated chapters derives from manuscript. */
  chapters?: StructureGroup[];
  /** Act config objects (same model as chapters). */
  acts?: StructureGroup[];
  /** A serial's arcs: ranges anchored on their first scene's title (src/serial/arcs.ts). Per draft, like `chapters`. Read with `parseArcs`; write with `updateArcs`. */
  arcs?: Arc[];
  /** Plotline config list (Plan → Grid columns). Membership derives from scene `plotlines` title arrays; array order = column order. */
  plotlines?: Plotline[];
  series?: SeriesInfo;
  /** Novel-level planning (logline/theme/genre/audience + planning-note pointer). */
  overview?: ProjectOverview;
  /** ISO 8601 timestamp stamped when this draft was created (own ctime is unreliable). Absent = pre-existing/unknown. */
  draftCreated?: string;
  /** Write panel "Next up" breadcrumb — a note to the next session. Per draft; lives here (not data.json) so it syncs between devices. */
  nextUp?: string;
  /**
   * Out of sight: hidden from Home and the project picker. Nothing else changes —
   * goals, history, compile, search and codex all still see the book. Story-level:
   * written to every draft, read off the base draft (`storyArchived`).
   */
  archived?: boolean;
  /**
   * The story's form: `"serial"`, or absent for a novel. Only gates rendering
   * (`src/serial/form.ts`; read it with `storyForm`, never raw: anything but
   * `"serial"` is a novel). Story-level like `archived`: written to every
   * draft, read off the base draft.
   */
  form?: string;
  /** A serial's settings (status, schedule, buffer status, planned total).
   *  Story-level like `form`. Read with `parseSerial`; write with `updateSerial`. */
  serial?: SerialSettings;
  /** The mark of a book made by the importer (`parseImported`, src/import/imported.ts). On that index only: New draft drops it from the copy. */
  imported?: unknown;
}

export function isMultiScene(draft: Draft): draft is MultipleSceneDraft {
  return draft.format === "scenes";
}

/**
 * The scenes that make up the manuscript: every scene except archived ones
 * (`inactive`), in manuscript order. Compile and every count or total (words,
 * scene counts, Track's breakdowns, targets, the stream) read this. Lists keep
 * reading `project.scenes` and show an archived scene dimmed, because its
 * place in the order is still the writer's. Not to be confused with an
 * archived BOOK (`inkswell.archived`), which hides but never excludes.
 */
export function countedScenes(project: Pick<Project, "scenes">): ResolvedScene[] {
  return project.scenes.filter((s) => !s.inactive);
}
