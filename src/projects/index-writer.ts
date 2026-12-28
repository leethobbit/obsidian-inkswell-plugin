/**
 * Persists project changes back to the index note.
 *
 * Uses `fileManager.processFrontMatter`, the only Obsidian API that edits a
 * note's frontmatter without rewriting its body. We only ever write to the index
 * note, and only its frontmatter — scene files are never touched. This upholds
 * Longform's core invariant.
 */

import { App, TFile } from "obsidian";
import { asRecord, writeFrontmatter } from "../lib/frontmatter";
import { resolveCompileValue } from "../compile/config";
import type { CompileConfig, OutputFormat } from "../compile/types";
import { parseDraft, writeDraftToFrontmatter } from "./draft-serialization";
import {
  Draft,
  IndentedScene,
  InkswellProjectData,
  ProjectGoals,
  ProjectOverview,
  SeriesInfo,
} from "./types";
import type { BeatAssignment, BeatSheet } from "../outliner/beat-templates";
import { renameSceneInBeats, setAssignment } from "../outliner/beats";
import { OutlineWrites, blockScenes, buildOutline, moveBlock, rebaseSceneOrder, serializeOutline } from "../outliner/outline";
import type { Plotline } from "../outliner/plotgrid";
import { passChapterAnchors, pinChapterConfig, renameSceneInChapters } from "../outliner/structure";
import type { StructureGroup } from "../outliner/structure";
import { removeScene } from "./scene-tree";
import type { RevisionDecision } from "../revisions/types";
import type { ChecklistItem, ChecklistTier, RevisionChecklistData } from "../revisions/checklist";
import { setChapterChecklistItem, setChecklistItem } from "../revisions/checklist";
import type { StyleEntry } from "../revisions/stylesheet";
import { type StoryForm, storedForm } from "../serial/form";
import { SerialPatch, SerialSettings, parseSerial } from "../serial/settings";
import { Arc, parseArcs, passArcAnchors, renameSceneInArcs } from "../serial/arcs";
import { SceneFacts, UnitMove, settleArcs } from "../serial/reorder";

/**
 * Write a full draft object to the index note's `longform` frontmatter.
 * CREATE-TIME ONLY: this replaces the whole block with a caller-built draft, so
 * it's correct for brand-new index notes (new project, draft copy) and nothing
 * else. Live edits go through {@link updateScenes} / {@link updateDraftFields},
 * which transform the CURRENT stored draft.
 */
export async function persistDraft(
  app: App,
  indexFile: TFile,
  draft: Draft
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    writeDraftToFrontmatter(fm, draft);
  });
}

/**
 * Parse the CURRENT draft out of a frontmatter object (inside a
 * processFrontMatter callback), or null when the note isn't a Longform index.
 */
function currentDraft(fm: Record<string, unknown>, indexFile: TFile): Draft | null {
  return parseDraft(fm["longform"], indexFile.basename);
}

/**
 * Apply a transform to the multi-scene draft's scene list and persist the
 * result. The draft — scene list included — is parsed from the file's CURRENT
 * frontmatter inside `processFrontMatter`, never taken from a caller snapshot:
 * a transform computed from a stale panel can therefore mis-position an entry
 * at worst, but can no longer drop scenes created (or resurrect scenes
 * deleted) since the panel rendered. No-op when the index isn't multi-scene.
 *
 * `chapters` (optional) transforms the CURRENT `inkswell.chapters` in the same
 * transaction — given the scene list before and after `transform` — e.g. to
 * anchor a new scene as its chapter's first; return `null` to leave it as is.
 *
 * `move` (for a drag or a Move up/down) names the scenes the writer moved,
 * given the list before `transform`, so a serial's arcs stay where they are
 * (`settleArcs`).
 */
export async function updateScenes(
  app: App,
  indexFile: TFile,
  transform: (scenes: IndentedScene[]) => IndentedScene[],
  chapters?: (
    current: StructureGroup[] | undefined,
    before: IndentedScene[],
    after: IndentedScene[]
  ) => StructureGroup[] | null,
  move?: { moved: (before: IndentedScene[]) => string[]; facts: SceneFacts }
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    if (!draft || draft.format !== "scenes") return;
    const after = transform(draft.scenes);
    writeDraftToFrontmatter(fm, { ...draft, scenes: after });
    const inkswell = { ...asRecord(fm["inkswell"]) };
    let changed = false;
    // An arc that started at a scene leaving the list passes its anchor on to
    // the scene that followed it, whichever transform removed it.
    const kept = new Set(after.map((s) => s.title));
    let arcs: unknown = inkswell["arcs"];
    for (const gone of draft.scenes.filter((s) => !kept.has(s.title))) {
      const passed = passArcAnchors(arcs, draft.scenes, gone.title);
      if (passed) {
        arcs = passed;
        changed = true;
      }
    }
    if (move) {
      const cfg = asArray<StructureGroup>(inkswell["chapters"]);
      const settled = settleArcs(
        arcs,
        { scenes: withFacts(draft.scenes, move.facts), chapters: cfg },
        { scenes: withFacts(after, move.facts), chapters: cfg },
        move.moved(draft.scenes)
      );
      if (settled) {
        arcs = settled;
        changed = true;
      }
    }
    if (changed) inkswell["arcs"] = arcs;
    if (chapters) {
      const cur = Array.isArray(inkswell["chapters"]) ? (inkswell["chapters"] as StructureGroup[]) : undefined;
      const next = chapters(cur, draft.scenes, after);
      if (next) {
        if (next.length === 0) delete inkswell["chapters"];
        else inkswell["chapters"] = next;
        changed = true;
      }
    }
    if (!changed) return;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

const withFacts = (scenes: readonly IndentedScene[], facts: SceneFacts) =>
  scenes.map((s) => ({ ...facts(s.title), title: s.title }));

/**
 * Drop a scene from the index. A chapter that opened with it passes its anchor
 * to the next scene in the same transaction (`passChapterAnchors`), so deleting
 * the first scene of the second of two same-named chapters doesn't fold its
 * remaining scenes into the first (#58).
 */
export async function removeSceneFromIndex(app: App, indexFile: TFile, title: string): Promise<void> {
  await updateScenes(
    app,
    indexFile,
    (scenes) => removeScene(scenes, title),
    (cur, before) => passChapterAnchors(cur, before, title)
  );
}

/**
 * Transform the CURRENT stored draft's non-structural fields (title, draftTitle,
 * ignoredFiles, …). Replaces whole-draft `persistDraft` calls from render-time
 * snapshots, which rewrote `longform.scenes` from stale state as a side effect.
 */
export async function updateDraftFields(
  app: App,
  indexFile: TFile,
  transform: (current: Draft) => Draft
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    if (!draft) return;
    writeDraftToFrontmatter(fm, transform(draft));
  });
}

/**
 * Rename a scene everywhere the index refers to it — the `longform.scenes`
 * title, any beat→scene links and chapter `firstScene` anchors — in ONE
 * processFrontMatter transaction, all
 * computed against current state. Replaces the old two-write sequences
 * (scenes map, then beats), which left a window where a concurrent write could
 * interleave and where beats briefly pointed at a dead title.
 */
export async function renameSceneInIndex(
  app: App,
  indexFile: TFile,
  oldTitle: string,
  newTitle: string
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    if (draft && draft.format === "scenes") {
      writeDraftToFrontmatter(fm, {
        ...draft,
        scenes: draft.scenes.map((s) => (s.title === oldTitle ? { ...s, title: newTitle } : s)),
      });
    }
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const raw = inkswell["beats"];
    const sheet = raw && typeof raw === "object" ? (raw as BeatSheet) : undefined;
    const next = renameSceneInBeats(sheet, oldTitle, newTitle);
    if (next) inkswell["beats"] = next;
    // Chapters anchored on this scene follow it (#58).
    const chapters = Array.isArray(inkswell["chapters"]) ? (inkswell["chapters"] as StructureGroup[]) : undefined;
    const anchors = renameSceneInChapters(chapters, oldTitle, newTitle);
    if (anchors) inkswell["chapters"] = anchors;
    // So do arcs that start at it.
    const arcs = renameSceneInArcs(inkswell["arcs"], oldTitle, newTitle);
    if (arcs) inkswell["arcs"] = arcs;
    if (next || anchors || arcs) fm["inkswell"] = inkswell;
  });
}

/**
 * Persist a full outline (manuscript order + acts + chapters config) in ONE
 * processFrontMatter transaction. The desired order is rebased onto the CURRENT
 * scene list ({@link rebaseSceneOrder}), so an outline serialized from a stale
 * tree can't drop concurrently-created scenes or resurrect deleted ones. The
 * acts/chapters arrays are whole-array by design — the outline editor owns
 * them; the single transaction is the mitigation for that residual. `move`
 * names the scenes the edit moved, for a serial's arcs (`settleArcs`): `facts`
 * as they were before it, `outline.sceneChapter` their chapters after it.
 * `undoing` = what the edit this one takes back did to the arcs: they go back
 * exactly, unless they changed since. Returns the arcs before and after.
 */
export async function persistOutline(
  app: App,
  indexFile: TFile,
  outline: Pick<OutlineWrites, "order" | "acts" | "chapters">,
  move?: { moved: readonly string[]; facts: SceneFacts; sceneChapter: OutlineWrites["sceneChapter"] },
  undoing?: ArcsChange
): Promise<ArcsChange> {
  const change: ArcsChange = { before: undefined, after: undefined };
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    const inkswell = { ...asRecord(fm["inkswell"]) };
    change.before = inkswell["arcs"];
    if (draft && draft.format === "scenes") {
      const scenes = rebaseSceneOrder(outline.order, draft.scenes);
      writeDraftToFrontmatter(fm, { ...draft, scenes });
      if (undoing && JSON.stringify(undoing.after) === JSON.stringify(change.before)) {
        if (undoing.before === undefined) delete inkswell["arcs"];
        else inkswell["arcs"] = undoing.before;
      } else if (move) {
        const { facts, sceneChapter } = move;
        const arcs = settleArcs(
          inkswell["arcs"],
          { scenes: withFacts(draft.scenes, facts), chapters: asArray<StructureGroup>(inkswell["chapters"]) },
          {
            scenes: withFacts(scenes, (title) => ({ ...facts(title), chapter: sceneChapter.get(title) ?? facts(title).chapter })),
            chapters: outline.chapters,
          },
          move.moved
        );
        if (arcs) inkswell["arcs"] = arcs;
      }
    }
    change.after = inkswell["arcs"];
    putStructure(inkswell, outline);
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
  return change;
}

/** `inkswell.arcs` around an outline write, as stored (undefined = no key). */
export interface ArcsChange {
  before: unknown;
  after: unknown;
}

/** Set the acts and chapters arrays; an empty one deletes its key. */
function putStructure(inkswell: Record<string, unknown>, w: Pick<OutlineWrites, "acts" | "chapters">): void {
  for (const key of ["acts", "chapters"] as const) {
    if (w[key].length === 0) delete inkswell[key];
    else inkswell[key] = w[key];
  }
}

/**
 * Move one release unit of a serial (a whole chapter, or a scene without one)
 * in ONE transaction, worked out on the CURRENT scene list, acts, chapters and
 * arcs. Nothing to rebase and nothing stale: two quick moves compose. `facts`
 * supplies what this note doesn't have (the scenes' strings, archived or not).
 * An index whose chapters are only in those strings gets its config written, as
 * with any outline edit; one with no chapters at all gets no new keys. Returns
 * the `act` string to write per scene of a chapter that changed act (usually
 * empty). Does nothing when either scene is gone.
 */
export async function persistUnitMove(
  app: App,
  indexFile: TFile,
  move: UnitMove,
  facts: (title: string) => ReturnType<SceneFacts> & { act?: string }
): Promise<Map<string, string>> {
  const acts = new Map<string, string>();
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    if (!draft || draft.format !== "scenes") return;
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const chapters = asArray<StructureGroup>(inkswell["chapters"]);
    const tree = buildOutline(
      asArray<StructureGroup>(inkswell["acts"]),
      chapters,
      draft.scenes.map((s) => ({ ...facts(s.title), title: s.title, path: null, indent: s.indent }))
    );
    const moved = blockScenes(tree, move.scene);
    if (moved.length === 0 || blockScenes(tree, move.target).length === 0) return;
    const next = moveBlock(tree, move.scene, move.target, move.after);
    const before = { scenes: withFacts(draft.scenes, facts), chapters };
    let after = before;
    if (next !== tree) {
      const old = serializeOutline(tree);
      const w = serializeOutline(next);
      after = { scenes: withFacts(w.order, facts), chapters: w.chapters };
      writeDraftToFrontmatter(fm, { ...draft, scenes: w.order });
      putStructure(inkswell, w);
      for (const title of moved) {
        const act = w.sceneAct.get(title) ?? "";
        if (act !== old.sceneAct.get(title)) acts.set(title, act);
      }
    }
    const arcs = settleArcs(inkswell["arcs"], before, after, moved, move.into);
    if (arcs) inkswell["arcs"] = arcs;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
  return acts;
}

/**
 * Persist a beat-scaffold's index changes — appended scenes, optional
 * acts/chapters config, and beat→scene links — in ONE transaction (previously
 * four sequential writes). Everything is checked against CURRENT state: scene
 * additions are dup-guarded by title, the acts/chapters are written only while
 * the index has none (structure that arrived since the dry run is kept whole,
 * #40), and a beat link is only applied where the current assignment is empty
 * (a note or link saved while the scaffold ran is never overwritten). Returns
 * how many scenes were actually appended, and whether the structure was written.
 */
export async function persistScaffoldIndex(
  app: App,
  indexFile: TFile,
  patch: {
    additions: IndentedScene[];
    acts?: StructureGroup[];
    chapters?: StructureGroup[];
    /** beat id → scene title to link (skipped where already assigned). */
    beatLinks: ReadonlyMap<string, string>;
    /** Template id for a sheet created from scratch by the links. */
    templateId: string;
  }
): Promise<{ addedScenes: number; structureWritten: boolean }> {
  let addedScenes = 0;
  let structureWritten = false;
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const draft = currentDraft(fm, indexFile);
    if (draft && draft.format === "scenes") {
      const have = new Set(draft.scenes.map((s) => s.title));
      const additions = patch.additions.filter((s) => !have.has(s.title));
      addedScenes = additions.length;
      writeDraftToFrontmatter(fm, { ...draft, scenes: [...draft.scenes, ...additions] });
    }

    const inkswell = { ...asRecord(fm["inkswell"]) };
    const hasStructure = [inkswell["acts"], inkswell["chapters"]].some((v) => Array.isArray(v) && v.length > 0);
    if ((patch.acts || patch.chapters) && !hasStructure) {
      structureWritten = true;
      if (patch.acts?.length) inkswell["acts"] = patch.acts;
      else if (patch.acts) delete inkswell["acts"];
      if (patch.chapters?.length) inkswell["chapters"] = patch.chapters;
      else if (patch.chapters) delete inkswell["chapters"];
    }

    const raw = inkswell["beats"];
    let sheet: BeatSheet =
      raw && typeof raw === "object"
        ? (raw as BeatSheet)
        : { template: patch.templateId, assignments: {} };
    let linked = false;
    for (const [beatId, title] of patch.beatLinks) {
      const cur = sheet.assignments[beatId] as
        | (BeatAssignment & { scene?: string })
        | undefined;
      if (cur?.scenes?.length || cur?.scene) continue;
      sheet = setAssignment(sheet, beatId, { scenes: [title] });
      linked = true;
    }
    if (linked) inkswell["beats"] = sheet;

    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
  return { addedScenes, structureWritten };
}

/**
 * Read-merge-write core for ONE `inkswell` sub-key: `compute` receives the
 * current parsed value of `inkswell[key]` (read from the file inside
 * `processFrontMatter`, never from a panel snapshot) and returns the next value
 * — or `undefined` to delete the key. Obsidian serializes `processFrontMatter`
 * per file, so the read-compute-write is atomic with respect to other writers.
 */
async function updateInkswellKey(
  app: App,
  indexFile: TFile,
  key: keyof InkswellProjectData,
  compute: (current: unknown) => unknown
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const next = compute(inkswell[key]);
    if (next === undefined) delete inkswell[key];
    else inkswell[key] = next;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

/** Narrow an unknown frontmatter value to an array (empty if not one). */
function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Mutate the compile config against its CURRENT stored value (or a fresh
 * default seeded with `fallbackFormat`). The mutator receives a clone, edits it
 * in place, and the result is written back — two panel edits issued from the
 * same rendered state therefore compose instead of overwriting each other.
 */
export async function updateCompile(
  app: App,
  indexFile: TFile,
  fallbackFormat: OutputFormat,
  mutate: (config: CompileConfig) => void
): Promise<void> {
  await updateInkswellKey(app, indexFile, "compile", (raw) => {
    const config = resolveCompileValue(raw, fallbackFormat);
    mutate(config);
    return config;
  });
}

/** Set or clear the Write panel's "Next up" breadcrumb (a scalar leaf). */
export async function updateNextUp(app: App, indexFile: TFile, text: string): Promise<void> {
  const next = text.trim();
  await updateInkswellKey(app, indexFile, "nextUp", () => next || undefined);
}

/** Archive (hide from Home) or unarchive ONE index — unarchiving deletes the key. */
export async function writeArchived(app: App, indexFile: TFile, archived: boolean): Promise<void> {
  await updateInkswellKey(app, indexFile, "archived", () => (archived ? true : undefined));
}

/** Set ONE index's form; a novel deletes the key. Story-level: callers write
 *  every draft (`setStoryForm`, `src/serial/story-actions.ts`). */
export async function writeForm(app: App, indexFile: TFile, form: StoryForm): Promise<void> {
  await updateInkswellKey(app, indexFile, "form", () => storedForm(form));
}

/**
 * Patch a serial's settings field by field against the CURRENT stored block: a
 * field set to `undefined` is removed, fields this version doesn't know are
 * kept, and an emptied block deletes the key. A patch that depends on the
 * current value (toggling one release day) is passed as a function of the
 * CURRENT settings, never built from a render-time snapshot (gotcha 10).
 * Story-level: callers write every draft (`updateStorySerial`).
 */
export async function updateSerial(
  app: App,
  indexFile: TFile,
  patch: SerialPatch | ((current: SerialSettings) => SerialPatch)
): Promise<void> {
  await updateInkswellKey(app, indexFile, "serial", (raw) => {
    const serial = { ...asRecord(raw) };
    const fields = typeof patch === "function" ? patch(parseSerial(raw)) : patch;
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined || value === null) delete serial[key];
      else serial[key] = value;
    }
    return Object.keys(serial).length === 0 ? undefined : serial;
  });
}

/**
 * Transform a draft's arcs (`inkswell.arcs`) against the CURRENT stored list.
 * The transform gets the parsed arcs; entries this version can't parse are
 * kept at the end untouched. An emptied list deletes the key. Per draft, like
 * `chapters` (arcs anchor on this draft's scene titles).
 */
export async function updateArcs(
  app: App,
  indexFile: TFile,
  transform: (current: Arc[]) => Arc[]
): Promise<void> {
  await updateInkswellKey(app, indexFile, "arcs", (raw) => {
    const current = parseArcs(raw);
    const ids = new Set(current.map((a) => a.id));
    const unparsed = asArray<unknown>(raw).filter((a) => {
      const id = a && typeof a === "object" ? (a as Record<string, unknown>)["id"] : undefined;
      return typeof id !== "string" || !ids.has(id);
    });
    const next = [...transform(current), ...unparsed];
    return next.length === 0 ? undefined : next;
  });
}

/** Stamp the draft's creation time (a scalar leaf — always safe to set). */
export async function persistDraftCreated(
  app: App,
  indexFile: TFile,
  iso: string
): Promise<void> {
  await updateInkswellKey(app, indexFile, "draftCreated", () => iso);
}

/**
 * Take the importer's mark off a New draft's copy of the index: its scenes were
 * copied, not imported, and Remove this import would take them as its own.
 */
export async function dropImportedMark(app: App, indexFile: TFile): Promise<void> {
  await updateInkswellKey(app, indexFile, "imported", () => undefined);
}

/**
 * Make this index hold the given `inkswell` keys exactly as `from` (another
 * index's CURRENT `inkswell` block) has them — a key `from` lacks is removed —
 * and leave every other key alone. The hand-over when the base draft is
 * deleted: the heir's own copies of the story-level keys are stale byte-copies
 * (#30).
 */
export async function adoptInkswellKeys(
  app: App,
  indexFile: TFile,
  from: Record<string, unknown>,
  keys: readonly string[]
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    for (const key of keys) {
      if (from[key] === undefined) delete inkswell[key];
      else inkswell[key] = from[key];
    }
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

/**
 * Transform the beat sheet against its CURRENT stored state. The transform gets
 * the current sheet (undefined when none) and returns the next sheet — or null
 * to skip the write (nothing to change). Panels express edits as deltas
 * (`setAssignment(cur, beatId, patch)`) so concurrent edits to other beats
 * are never overwritten.
 */
export async function updateBeats(
  app: App,
  indexFile: TFile,
  transform: (current: BeatSheet | undefined) => BeatSheet | null
): Promise<void> {
  await updateInkswellKey(app, indexFile, "beats", (raw) => {
    const current =
      raw && typeof raw === "object" ? (raw as BeatSheet) : undefined;
    const next = transform(current);
    if (next === null) return raw; // no change — keep what's stored
    // A sheet with no assignments and the default template is still kept —
    // an explicit template choice is user state even before any notes exist.
    return next;
  });
}

/** Apply one checklist-item patch against the CURRENT stored checklist. */
export async function persistChecklistItem(
  app: App,
  indexFile: TFile,
  tier: ChecklistTier,
  id: string,
  patch: Partial<ChecklistItem>
): Promise<void> {
  await updateInkswellKey(app, indexFile, "revisionChecklist", (raw) => {
    const current =
      raw && typeof raw === "object" ? (raw as RevisionChecklistData) : undefined;
    const next = setChecklistItem(current, tier, id, patch);
    return Object.keys(next).length === 0 ? undefined : next;
  });
}

/**
 * Apply one chapter-checklist patch against the CURRENT stored checklist, and
 * in the same transaction pin the chapter's id as a config entry when it has
 * none yet (derived `c:<title>` ids follow occurrence order, so a same-named
 * chapter added earlier would otherwise inherit the ticks; see pinChapterConfig).
 */
export async function persistChapterChecklistItem(
  app: App,
  indexFile: TFile,
  chapter: { id: string; title: string; firstScene?: string },
  id: string,
  patch: Partial<ChecklistItem>
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const raw = inkswell["revisionChecklist"];
    const current = raw && typeof raw === "object" ? (raw as RevisionChecklistData) : undefined;
    const next = setChapterChecklistItem(current, chapter.id, id, patch);
    if (Object.keys(next).length === 0) delete inkswell["revisionChecklist"];
    else inkswell["revisionChecklist"] = next;
    if (next.chapter?.[chapter.id]) {
      const cur = Array.isArray(inkswell["chapters"]) ? (inkswell["chapters"] as StructureGroup[]) : undefined;
      const pinned = pinChapterConfig(cur, chapter);
      if (pinned) inkswell["chapters"] = pinned;
    }
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

/** Transform the revision-decision list against its CURRENT stored state. */
export async function updateDecisions(
  app: App,
  indexFile: TFile,
  transform: (current: RevisionDecision[]) => RevisionDecision[]
): Promise<void> {
  await updateInkswellKey(app, indexFile, "revisions", (raw) => {
    const next = transform(asArray<RevisionDecision>(raw));
    return next.length === 0 ? undefined : next;
  });
}

/**
 * Merge a field-level goals patch against the CURRENT stored goals. A field set
 * to `undefined` is removed; an emptied goals object deletes the key.
 */
export async function persistGoalsPatch(
  app: App,
  indexFile: TFile,
  patch: Partial<ProjectGoals>
): Promise<void> {
  await updateInkswellKey(app, indexFile, "goals", (raw) => {
    const goals = { ...asRecord(raw) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === null) delete goals[key];
      else goals[key] = value;
    }
    return Object.keys(goals).length === 0 ? undefined : goals;
  });
}

/** Transform the style-sheet entry list against its CURRENT stored state. */
export async function updateStyleEntries(
  app: App,
  indexFile: TFile,
  transform: (current: StyleEntry[]) => StyleEntry[]
): Promise<void> {
  await updateInkswellKey(app, indexFile, "styleSheet", (raw) => {
    const entries = asArray<StyleEntry>(asRecord(raw)["entries"]);
    const next = transform(entries);
    return next.length === 0 ? undefined : { entries: next };
  });
}

/**
 * Transform the tracked-arc character list against its CURRENT stored state.
 * The stored form is wikilinks; callers work in plain names — parse/serialize
 * are injected so this module stays free of codex imports.
 */
export async function updateArcTracked(
  app: App,
  indexFile: TFile,
  transform: (currentNames: string[]) => string[],
  codec: { parse: (raw: unknown) => string[]; serialize: (names: string[]) => string[] }
): Promise<void> {
  await updateInkswellKey(app, indexFile, "arcTracked", (raw) => {
    const next = transform(codec.parse(raw));
    return next.length === 0 ? undefined : codec.serialize(next);
  });
}

/**
 * Mutate the project's `inkswell.publishing` sub-object in place via `mutator`,
 * then write it back whole. Needed because `persistInkswellData` shallow-merges —
 * patching `{ publishing }` would replace the entire sub-object, so callers that
 * change one nested field must read-merge-write (the `writeSeries` pattern).
 */
export async function persistPublishing(
  app: App,
  indexFile: TFile,
  mutator: (publishing: Record<string, unknown>) => void
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const publishing = { ...asRecord(inkswell["publishing"]) };
    mutator(publishing);
    if (Object.keys(publishing).length === 0) delete inkswell["publishing"];
    else inkswell["publishing"] = publishing;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

/**
 * Merge a partial overview patch into `inkswell.overview` (read-merge-write), like
 * `persistPublishing`. A raw `persistInkswellData({ overview })` would shallow-merge
 * at the top level and clobber sibling overview fields — this preserves them. Keys
 * set to empty string / undefined are dropped so cleared fields don't linger.
 */
export async function persistOverview(
  app: App,
  indexFile: TFile,
  patch: Partial<ProjectOverview>
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const overview = { ...asRecord(inkswell["overview"]) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === null || value === "") delete overview[key];
      else overview[key] = value;
    }
    if (Object.keys(overview).length === 0) delete inkswell["overview"];
    else inkswell["overview"] = overview;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
}

/**
 * Point the story at a new cover (`cover` = "" removes it) and record whether
 * Inkswell created that file (`uploaded`). Returns the cover Inkswell had
 * created BEFORE this write, read from the CURRENT frontmatter (never a render
 * snapshot): the only file a caller may trash, after this write landed.
 */
export async function persistCover(
  app: App,
  indexFile: TFile,
  cover: string,
  uploaded: boolean
): Promise<string | null> {
  let previous: string | null = null;
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const inkswell = { ...asRecord(fm["inkswell"]) };
    const overview = { ...asRecord(inkswell["overview"]) };
    const cur = overview["cover"];
    previous = typeof cur === "string" && cur && overview["coverUploaded"] === cur ? cur : null;
    if (cover) overview["cover"] = cover;
    else delete overview["cover"];
    if (cover && uploaded) overview["coverUploaded"] = cover;
    else delete overview["coverUploaded"];
    if (Object.keys(overview).length === 0) delete inkswell["overview"];
    else inkswell["overview"] = overview;
    if (Object.keys(inkswell).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = inkswell;
  });
  return previous === cover ? null : previous;
}

/**
 * Transform the plotline config list against its CURRENT stored state (the
 * Plot Grid's pure ops — upsert/move/remove by stable id — compose here, so a
 * color change and a reorder issued from the same rendered grid both land).
 * A transform returning its input unchanged skips the write; an emptied list
 * deletes the key.
 */
export async function updatePlotlines(
  app: App,
  indexFile: TFile,
  transform: (current: Plotline[]) => Plotline[]
): Promise<void> {
  await updateInkswellKey(app, indexFile, "plotlines", (raw) => {
    const current = asArray<Plotline>(raw);
    const next = transform(current);
    if (next === current) return raw; // pure-op no-op — keep what's stored
    return next.length === 0 ? undefined : next;
  });
}

/**
 * Set or clear a book's series membership under `inkswell.series`. Passing null
 * removes it (and drops the `inkswell` key entirely if nothing else remains).
 */
export async function writeSeries(
  app: App,
  indexFile: TFile,
  series: SeriesInfo | null
): Promise<void> {
  await writeFrontmatter(app, indexFile, (fm: Record<string, unknown>) => {
    const existing = asRecord(fm["inkswell"]);
    if (series && series.name.trim()) {
      existing["series"] =
        series.order != null
          ? { name: series.name.trim(), order: series.order }
          : { name: series.name.trim() };
    } else {
      delete existing["series"];
    }
    if (Object.keys(existing).length === 0) delete fm["inkswell"];
    else fm["inkswell"] = existing;
  });
}
