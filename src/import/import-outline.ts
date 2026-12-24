/**
 * The import preview's outline (plan §8.2 "Outline preview"), PURE: the plan
 * flattened into rows (front matter, parts, chapters, back matter) and the
 * fixes each row's ⋯ menu offers, as `OutlineEdit`s the state applies.
 * Scenes are listed per chapter on demand (`sceneRows`), so a 1,500-chapter
 * outline only builds its chapter rows until one is opened.
 */
import type { MessageKey } from "../i18n";
import type { OutlineEdit } from "./import-state";
import { collapseWhitespace } from "./plan-paths";
import { defaultSegmentAction } from "./split";
import type { ImportPlan, PlanAct, PlanChapter, PlanFlag, PlanScene, PlanSegment, SegmentKind, SplitEdits } from "./types";

/** One item of a row's ⋯ menu: its label and the fix it makes (rename asks for the title first). */
export interface RowAction {
  label: MessageKey;
  /** "rename" asks for a title, then applies `{ op: "rename", start, title, auto }`. */
  edit: OutlineEdit | { op: "rename"; start: number; current: string; auto?: string };
}

export type OutlineRow =
  | { kind: "segment"; segment: PlanSegment; label: MessageKey; actions: RowAction[] }
  | { kind: "act"; act: PlanAct; actions: RowAction[] }
  | {
      kind: "chapter";
      chapter: PlanChapter;
      /** Index into `plan.chapters` (for `sceneRows`). */
      index: number;
      /** Title "" (no chapters): shown with a label, never renamed. */
      untitled: boolean;
      actions: RowAction[];
    };

export interface SceneRow {
  scene: PlanScene;
  actions: RowAction[];
}

export const SEGMENT_LABELS: Record<SegmentKind, MessageKey> = {
  contents: "import.segment.contents",
  copyright: "import.segment.copyright",
  "title-page": "import.segment.titlePage",
  other: "import.segment.frontMatter",
  "back-matter": "import.segment.backMatter",
};

export const FLAG_LABELS: Record<PlanFlag, MessageKey> = {
  "very-short": "import.flag.veryShort",
  "very-long": "import.flag.veryLong",
  "looks-like-toc": "import.flag.looksLikeToc",
  "first-chapter-heavy": "import.flag.firstChapterHeavy",
  "short-median": "import.flag.shortMedian",
};

/** Plan-level warnings (never auto-fixed), shown above the outline. */
export const PLAN_FLAG_WARNINGS: Partial<Record<PlanFlag, MessageKey>> = {
  "short-median": "import.warn.shortMedian",
  "first-chapter-heavy": "import.warn.firstChapterHeavy",
  "looks-like-toc": "import.warn.looksLikeToc",
};

function rename(start: number, current: string, renamed: boolean): RowAction {
  // With no rename yet, the title shown is the automatic one.
  return { label: "import.action.rename", edit: { op: "rename", start, current, ...(renamed ? {} : { auto: current }) } };
}

/** Starts of the back-matter segments the plan keeps (they're also in `plan.chapters`). */
function keptBackStarts(plan: ImportPlan): Set<number> {
  return new Set(plan.segments.filter((s) => s.position === "back" && s.action === "keep").map((s) => s.start));
}

function segmentActions(seg: PlanSegment, edits: SplitEdits): RowAction[] {
  const auto = defaultSegmentAction(seg.kind);
  const actions: RowAction[] = [
    seg.action === "keep"
      ? { label: "import.action.skip", edit: { op: "segment", start: seg.start, action: "skip", auto } }
      : { label: "import.action.keep", edit: { op: "segment", start: seg.start, action: "keep", auto } },
  ];
  // A kept segment's title becomes a scene (front) or chapter (back) title.
  if (seg.action === "keep") actions.push(rename(seg.start, seg.title, edits.rename?.[seg.start] !== undefined));
  return actions;
}

function chapterActions(plan: ImportPlan, chapter: PlanChapter, index: number, edits: SplitEdits): RowAction[] {
  const actions: RowAction[] = [];
  if (chapter.title) actions.push(rename(chapter.start, chapter.title, edits.rename?.[chapter.start] !== undefined));
  // The splitter never merges the first chapter (there's nothing before it).
  if (index > 0 && chapter.title) {
    actions.push({ label: "import.action.mergeChapter", edit: { op: "merge-chapter", start: chapter.start } });
  }
  if (plan.rules.splitScenes) {
    if (edits.noSceneSplit?.includes(chapter.start)) {
      actions.push({ label: "import.action.splitChapter", edit: { op: "scene-split", start: chapter.start, split: true } });
    } else if (chapter.scenes.length > 1) {
      actions.push({ label: "import.action.dontSplitChapter", edit: { op: "scene-split", start: chapter.start, split: false } });
    }
  }
  return actions;
}

/**
 * The outline's rows in manuscript order: front-matter segments, then parts
 * and chapters by position (a part before the chapters it holds), then
 * back-matter segments. Kept back matter shows once, as its segment row.
 */
export function outlineRows(plan: ImportPlan, edits: SplitEdits): OutlineRow[] {
  const rows: OutlineRow[] = [];
  for (const seg of plan.segments) {
    if (seg.position === "front") rows.push({ kind: "segment", segment: seg, label: SEGMENT_LABELS[seg.kind], actions: segmentActions(seg, edits) });
  }
  const back = keptBackStarts(plan);
  const body: { start: number; order: number; row: OutlineRow }[] = [];
  for (const act of plan.acts) {
    body.push({
      start: act.start,
      order: 0,
      row: { kind: "act", act, actions: [rename(act.start, act.title, edits.rename?.[act.start] !== undefined)] },
    });
  }
  plan.chapters.forEach((chapter, index) => {
    if (back.has(chapter.start)) return;
    body.push({
      start: chapter.start,
      order: 1,
      row: {
        kind: "chapter",
        chapter,
        index,
        untitled: collapseWhitespace(chapter.title) === "",
        actions: chapterActions(plan, chapter, index, edits),
      },
    });
  });
  body.sort((a, b) => a.start - b.start || a.order - b.order);
  for (const b of body) rows.push(b.row);
  for (const seg of plan.segments) {
    if (seg.position === "back") rows.push({ kind: "segment", segment: seg, label: SEGMENT_LABELS[seg.kind], actions: segmentActions(seg, edits) });
  }
  return rows;
}

/** A chapter's scenes with their fixes: rename (unless the scene shares the chapter's start) and merge with the previous one. */
export function sceneRows(plan: ImportPlan, chapterIndex: number, edits: SplitEdits): SceneRow[] {
  const chapter = plan.chapters[chapterIndex];
  if (!chapter) return [];
  return chapter.scenes.map((scene, k) => {
    const actions: RowAction[] = [];
    // A scene that starts where its chapter does takes the chapter's title (split.ts sceneTitle).
    if (scene.start !== chapter.start) actions.push(rename(scene.start, scene.title, edits.rename?.[scene.start] !== undefined));
    if (k > 0) actions.push({ label: "import.action.mergeScene", edit: { op: "merge-scene", start: scene.start } });
    return { scene, actions };
  });
}

/** The counts the dialog's summary line and Create button show. */
export interface PlanSummary {
  /** Chapters the book gets (0 when nothing is split into chapters). */
  chapters: number;
  scenes: number;
  words: number;
  /** Notes the run creates: every scene, Import notes and the index. */
  notes: number;
}

export function planSummary(plan: ImportPlan): PlanSummary {
  let scenes = plan.opening.length;
  let chapters = 0;
  for (const c of plan.chapters) {
    scenes += c.scenes.length;
    // plan-paths' rule: an untitled chapter is "no chapters".
    if (collapseWhitespace(c.title)) chapters++;
  }
  return { chapters, scenes, words: plan.words, notes: scenes + 2 };
}
