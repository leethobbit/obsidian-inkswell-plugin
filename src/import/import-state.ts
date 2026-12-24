/**
 * The import dialog's preview state (plan §8.2), PURE: the split rules, the
 * writer's manual fixes (`SplitEdits`), an undo history, and the choices the
 * rule pickers offer. The modal holds one `PreviewState`, re-splits with
 * `planFor`, and renders; every change here returns a new state.
 *
 * Edits are keyed to paragraph indexes. A change to the chapter, part or
 * scene rules gives the same indexes other meanings (a renamed scene start
 * can become a chapter start), so it clears the edits; the comments choice
 * doesn't. Undo brings back the rules and edits before the last change.
 */
import type { MessageKey } from "../i18n";
import type { StoryForm } from "../serial/form";
import { splitPlan } from "./split";
import type { ChapterRule, DetectedCounts, ImportPlan, ReadResult, SplitEdits, SplitRules } from "./types";

export interface PreviewState {
  rules: SplitRules;
  edits: SplitEdits;
  /** Earlier rules + edits, newest last (Undo). */
  history: { rules: SplitRules; edits: SplitEdits }[];
  /** The writer set "Split chapters into scenes" by hand: a form change no longer flips it. */
  splitTouched: boolean;
}

/** Undo keeps this many steps. */
export const HISTORY_LIMIT = 100;

export function initialState(rules: SplitRules): PreviewState {
  return { rules, edits: {}, history: [], splitTouched: false };
}

/** The plan for a state (the splitter caches per-source work, so this is the cheap re-split). */
export function planFor(read: ReadResult, state: PreviewState): ImportPlan {
  return splitPlan(read, state.rules, state.edits);
}

/** How many manual fixes the edits hold. */
export function editCount(edits: SplitEdits): number {
  return (
    (edits.mergeChapter?.length ?? 0) +
    (edits.mergeScene?.length ?? 0) +
    (edits.noSceneSplit?.length ?? 0) +
    Object.keys(edits.rename ?? {}).length +
    Object.keys(edits.segment ?? {}).length
  );
}

function push(state: PreviewState): PreviewState["history"] {
  const history = [...state.history, { rules: state.rules, edits: state.edits }];
  return history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
}

function sameChapterRule(a: ChapterRule, b: ChapterRule): boolean {
  return a.by === b.by && (a.by !== "heading" || b.by !== "heading" || a.level === b.level);
}

function sameActRule(a: SplitRules["acts"], b: SplitRules["acts"]): boolean {
  return a.by === b.by && (a.by !== "heading" || b.by !== "heading" || a.level === b.level);
}

/** True when going from `a` to `b` changes where units start (edits keyed to them go stale). */
export function structureChanges(a: SplitRules, b: SplitRules): boolean {
  return (
    !sameChapterRule(a.chapters, b.chapters) ||
    !sameActRule(a.acts, b.acts) ||
    a.splitScenes !== b.splitScenes ||
    a.blankLineBreaks !== b.blankLineBreaks
  );
}

/**
 * Rules that make sense together: parts by heading must sit at or above a
 * heading chapter level (below it they'd be scenes), so they fall back to
 * none when the chapter rule moves above them.
 */
export function normalizeRules(rules: SplitRules): SplitRules {
  const { chapters, acts } = rules;
  if (acts.by === "heading" && chapters.by === "heading" && acts.level > chapters.level) {
    return { ...rules, acts: { by: "none" } };
  }
  return rules;
}

/**
 * Change some rules. A structural change (chapters, parts, scene splitting,
 * blank-line gaps) clears the edits; Undo brings them back.
 */
export function changeRules(state: PreviewState, patch: Partial<SplitRules>): PreviewState {
  const rules = normalizeRules({ ...state.rules, ...patch });
  const structural = structureChanges(state.rules, rules);
  if (!structural && rules.comments === state.rules.comments) return state;
  return {
    rules,
    edits: structural ? {} : state.edits,
    history: push(state),
    splitTouched: state.splitTouched || patch.splitScenes !== undefined,
  };
}

/**
 * The book's form changed (decision 2): scenes are split by default for a
 * novel and not for a serial, unless the writer already chose.
 */
export function changeForm(state: PreviewState, form: StoryForm): PreviewState {
  if (state.splitTouched) return state;
  const splitScenes = form === "novel";
  if (state.rules.splitScenes === splitScenes) return state;
  const next = changeRules(state, { splitScenes });
  return { ...next, splitTouched: false };
}

/** One manual fix from the outline preview (plan §8.2 "a row's ⋯ menu"). */
export type OutlineEdit =
  /** The chapter starting at `start` joins the previous chapter (its heading becomes prose). */
  | { op: "merge-chapter"; start: number }
  /** The scene starting at `start` joins the previous scene (a break between them stays as `* * *`). */
  | { op: "merge-scene"; start: number }
  /** The chapter starting at `start` is (or is again) split into scenes. */
  | { op: "scene-split"; start: number; split: boolean }
  /** A chapter, scene, part or segment title; renaming back to `auto` (the title with no rename) clears it. */
  | { op: "rename"; start: number; title: string; auto?: string }
  /** Keep or skip a front/back-matter segment; `auto` is its default. */
  | { op: "segment"; start: number; action: "keep" | "skip"; auto: "keep" | "skip" };

const withNumber = (list: number[] | undefined, n: number): number[] =>
  list?.includes(n) ? list : [...(list ?? []), n];
const withoutNumber = (list: number[] | undefined, n: number): number[] | undefined => {
  const next = (list ?? []).filter((x) => x !== n);
  return next.length ? next : undefined;
};

function setKey<V>(map: Record<number, V> | undefined, key: number, value: V | undefined): Record<number, V> | undefined {
  const next = { ...(map ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return Object.keys(next).length ? next : undefined;
}

function clean(edits: SplitEdits): SplitEdits {
  const out: SplitEdits = {};
  if (edits.mergeChapter?.length) out.mergeChapter = edits.mergeChapter;
  if (edits.mergeScene?.length) out.mergeScene = edits.mergeScene;
  if (edits.noSceneSplit?.length) out.noSceneSplit = edits.noSceneSplit;
  if (edits.rename && Object.keys(edits.rename).length) out.rename = edits.rename;
  if (edits.segment && Object.keys(edits.segment).length) out.segment = edits.segment;
  return out;
}

/** The edits after one outline fix. Pure; unchanged edits come back as the same object. */
export function applyEdit(edits: SplitEdits, edit: OutlineEdit): SplitEdits {
  switch (edit.op) {
    case "merge-chapter":
      if (edits.mergeChapter?.includes(edit.start)) return edits;
      return clean({ ...edits, mergeChapter: withNumber(edits.mergeChapter, edit.start) });
    case "merge-scene":
      if (edits.mergeScene?.includes(edit.start)) return edits;
      return clean({ ...edits, mergeScene: withNumber(edits.mergeScene, edit.start) });
    case "scene-split": {
      const off = edits.noSceneSplit?.includes(edit.start) ?? false;
      if (off === !edit.split) return edits;
      return clean({
        ...edits,
        noSceneSplit: edit.split ? withoutNumber(edits.noSceneSplit, edit.start) : withNumber(edits.noSceneSplit, edit.start),
      });
    }
    case "rename": {
      const title = edit.title.replace(/\s+/g, " ").trim();
      // An empty title isn't a rename (a chapter titled "" would turn chapterless).
      if (!title) return edits;
      const value = title === edit.auto ? undefined : title;
      if (edits.rename?.[edit.start] === value) return edits;
      return clean({ ...edits, rename: setKey(edits.rename, edit.start, value) });
    }
    case "segment": {
      const value = edit.action === edit.auto ? undefined : edit.action;
      if (edits.segment?.[edit.start] === value) return edits;
      return clean({ ...edits, segment: setKey(edits.segment, edit.start, value) });
    }
  }
}

/** Apply an outline fix to the state (recorded for Undo; a no-op records nothing). */
export function edit(state: PreviewState, change: OutlineEdit): PreviewState {
  const edits = applyEdit(state.edits, change);
  if (edits === state.edits) return state;
  return { ...state, edits, history: push(state) };
}

/** Undo the last rule change or outline fix. */
export function undo(state: PreviewState): PreviewState {
  const last = state.history[state.history.length - 1];
  if (!last) return state;
  return { ...state, rules: last.rules, edits: last.edits, history: state.history.slice(0, -1) };
}

/** Drop every outline fix (the rules stay). Undo brings them back. */
export function resetEdits(state: PreviewState): PreviewState {
  if (editCount(state.edits) === 0) return state;
  return { ...state, edits: {}, history: push(state) };
}

// ---------------------------------------------------------------------------
// Rule pickers (plan §8.2: "the detected counts are shown in each option")

export interface RuleChoice<T> {
  /** Stable value for a `<select>`. */
  value: string;
  rule: T;
  label: MessageKey;
  vars?: Record<string, number>;
}

export function chapterRuleValue(rule: ChapterRule): string {
  return rule.by === "heading" ? `heading:${rule.level}` : rule.by;
}

export function actRuleValue(rule: SplitRules["acts"]): string {
  return rule.by === "heading" ? `heading:${rule.level}` : rule.by;
}

/**
 * "Chapters from" options: each heading level found (with its count), then
 * "Chapter" lines and page breaks when there are any, then "Don't split".
 * The current rule is always offered, even with nothing found.
 */
export function chapterRuleChoices(detected: DetectedCounts, current: ChapterRule): RuleChoice<ChapterRule>[] {
  const out: RuleChoice<ChapterRule>[] = [];
  const levels = new Map(detected.headingLevels.map((h) => [h.level, h.count]));
  if (current.by === "heading" && !levels.has(current.level)) levels.set(current.level, 0);
  for (const [level, count] of [...levels.entries()].sort((a, b) => a[0] - b[0])) {
    out.push({ value: `heading:${level}`, rule: { by: "heading", level }, label: "import.rules.chapters.heading", vars: { level, count } });
  }
  if (detected.chapterLines > 0 || current.by === "lines") {
    out.push({ value: "lines", rule: { by: "lines" }, label: "import.rules.chapters.lines", vars: { count: detected.chapterLines } });
  }
  if (detected.pageBreaks > 0 || current.by === "pageBreaks") {
    out.push({ value: "pageBreaks", rule: { by: "pageBreaks" }, label: "import.rules.chapters.pageBreaks", vars: { count: detected.pageBreaks } });
  }
  out.push({ value: "none", rule: { by: "none" }, label: "import.rules.chapters.none" });
  return out;
}

/**
 * "Parts from" options: none, each heading level at or above a heading
 * chapter level (any level when chapters don't come from headings), and
 * "Part" lines.
 */
export function actRuleChoices(detected: DetectedCounts, chapters: ChapterRule, current: SplitRules["acts"]): RuleChoice<SplitRules["acts"]>[] {
  const out: RuleChoice<SplitRules["acts"]>[] = [{ value: "none", rule: { by: "none" }, label: "import.rules.acts.none" }];
  const levels = new Map(detected.headingLevels.map((h) => [h.level, h.count]));
  if (current.by === "heading" && !levels.has(current.level)) levels.set(current.level, 0);
  for (const [level, count] of [...levels.entries()].sort((a, b) => a[0] - b[0])) {
    if (chapters.by === "heading" && level > chapters.level) continue;
    out.push({ value: `heading:${level}`, rule: { by: "heading", level }, label: "import.rules.acts.heading", vars: { level, count } });
  }
  out.push({ value: "lines", rule: { by: "lines" }, label: "import.rules.acts.lines" });
  return out;
}
