/**
 * The import preview's state (import-state.ts, plan §8.2): rule changes,
 * outline fixes as SplitEdits, undo, and the rule pickers' choices.
 */
import { describe, expect, it } from "vitest";
import {
  HISTORY_LIMIT,
  actRuleChoices,
  applyEdit,
  changeForm,
  changeRules,
  chapterRuleChoices,
  edit,
  editCount,
  initialState,
  normalizeRules,
  planFor,
  resetEdits,
  structureChanges,
  undo,
} from "../src/import/import-state";
import { detectRules, splitPlan } from "../src/import/split";
import type { DetectedCounts, SplitEdits, SplitRules } from "../src/import/types";
import { book, chapterStart } from "./helpers/import-paras";

const RULES: SplitRules = {
  chapters: { by: "heading", level: 1 },
  acts: { by: "none" },
  splitScenes: true,
  blankLineBreaks: false,
  comments: "notes",
};

const withEdits = (edits: SplitEdits) => ({ ...initialState(RULES), edits });

describe("rule changes", () => {
  it("a structural change clears the edits; Undo brings rules and edits back", () => {
    const s0 = withEdits({ rename: { 4: "Salt" } });
    const s1 = changeRules(s0, { chapters: { by: "none" } });
    expect(s1.rules.chapters).toEqual({ by: "none" });
    expect(s1.edits).toEqual({});
    expect(s1.history).toHaveLength(1);
    const back = undo(s1);
    expect(back.rules).toEqual(RULES);
    expect(back.edits).toEqual({ rename: { 4: "Salt" } });
    expect(back.history).toEqual([]);
  });

  it("every structural rule counts: chapters, chapter level, parts, scene splitting, blank-line gaps", () => {
    expect(structureChanges(RULES, { ...RULES, chapters: { by: "heading", level: 2 } })).toBe(true);
    expect(structureChanges(RULES, { ...RULES, chapters: { by: "lines" } })).toBe(true);
    expect(structureChanges(RULES, { ...RULES, acts: { by: "lines" } })).toBe(true);
    expect(structureChanges(RULES, { ...RULES, splitScenes: false })).toBe(true);
    expect(structureChanges(RULES, { ...RULES, blankLineBreaks: true })).toBe(true);
    expect(structureChanges(RULES, { ...RULES, comments: "omit" })).toBe(false);
    expect(structureChanges(RULES, { ...RULES, chapters: { by: "heading", level: 1 } })).toBe(false);
  });

  it("the comments choice keeps the edits (it doesn't move any unit), and is undoable", () => {
    const s0 = withEdits({ rename: { 4: "Salt" } });
    const s1 = changeRules(s0, { comments: "omit" });
    expect(s1.rules.comments).toBe("omit");
    expect(s1.edits).toBe(s0.edits);
    expect(undo(s1).rules.comments).toBe("notes");
  });

  it("a change to the same rules is no change (same state, nothing to undo)", () => {
    const s0 = initialState(RULES);
    expect(changeRules(s0, { chapters: { by: "heading", level: 1 }, comments: "notes" })).toBe(s0);
  });

  it("parts by a heading deeper than the chapters' fall back to none", () => {
    expect(normalizeRules({ ...RULES, chapters: { by: "heading", level: 1 }, acts: { by: "heading", level: 2 } }).acts).toEqual({ by: "none" });
    // At the chapter level ("Part One" and "Chapter 1" both Heading 1) and above, they stay.
    expect(normalizeRules({ ...RULES, chapters: { by: "heading", level: 1 }, acts: { by: "heading", level: 1 } }).acts).toEqual({ by: "heading", level: 1 });
    expect(normalizeRules({ ...RULES, chapters: { by: "heading", level: 2 }, acts: { by: "heading", level: 1 } }).acts).toEqual({ by: "heading", level: 1 });
    const s = changeRules(initialState({ ...RULES, chapters: { by: "heading", level: 2 }, acts: { by: "heading", level: 1 } }), {
      chapters: { by: "heading", level: 1 },
      acts: { by: "heading", level: 2 },
    });
    expect(s.rules.acts).toEqual({ by: "none" });
  });
});

describe("the book's form flips scene splitting until the writer chooses (decision 2)", () => {
  it("serial turns scene splitting off, novel back on; neither counts as the writer's choice", () => {
    const serial = changeForm(initialState(RULES), "serial");
    expect(serial.rules.splitScenes).toBe(false);
    expect(serial.splitTouched).toBe(false);
    const novel = changeForm(serial, "novel");
    expect(novel.rules.splitScenes).toBe(true);
    expect(novel.splitTouched).toBe(false);
  });

  it("once the writer sets scene splitting by hand, a form change leaves it", () => {
    const touched = changeRules(initialState(RULES), { splitScenes: false });
    expect(touched.splitTouched).toBe(true);
    expect(changeForm(touched, "novel")).toBe(touched);
    // Another rule doesn't count as choosing scene splitting.
    expect(changeRules(initialState(RULES), { comments: "omit" }).splitTouched).toBe(false);
  });

  it("a form that already matches changes nothing", () => {
    const s = initialState(RULES);
    expect(changeForm(s, "novel")).toBe(s);
  });
});

describe("outline fixes (SplitEdits)", () => {
  it("merges add a start once; a repeat is the same object", () => {
    const a = applyEdit({}, { op: "merge-chapter", start: 8 });
    expect(a).toEqual({ mergeChapter: [8] });
    expect(applyEdit(a, { op: "merge-chapter", start: 8 })).toBe(a);
    const b = applyEdit(a, { op: "merge-scene", start: 3 });
    expect(b).toEqual({ mergeChapter: [8], mergeScene: [3] });
    expect(applyEdit(b, { op: "merge-scene", start: 3 })).toBe(b);
  });

  it("scene splitting per chapter toggles, and the key goes when empty", () => {
    const off = applyEdit({}, { op: "scene-split", start: 0, split: false });
    expect(off).toEqual({ noSceneSplit: [0] });
    expect(applyEdit(off, { op: "scene-split", start: 0, split: false })).toBe(off);
    expect(applyEdit(off, { op: "scene-split", start: 0, split: true })).toEqual({});
    const none = {};
    expect(applyEdit(none, { op: "scene-split", start: 0, split: true })).toBe(none);
  });

  it("rename tidies whitespace, ignores an empty title, and renaming back to the automatic title clears it", () => {
    const a = applyEdit({}, { op: "rename", start: 4, title: "  Salt \n and   Iron ", auto: "Chapter 2" });
    expect(a).toEqual({ rename: { 4: "Salt and Iron" } });
    expect(applyEdit(a, { op: "rename", start: 4, title: "   " })).toBe(a);
    expect(applyEdit(a, { op: "rename", start: 4, title: "Salt and Iron" })).toBe(a);
    expect(applyEdit(a, { op: "rename", start: 4, title: "Chapter 2", auto: "Chapter 2" })).toEqual({});
    // With no automatic title known, the same text is kept as a rename.
    expect(applyEdit({}, { op: "rename", start: 4, title: "Chapter 2" })).toEqual({ rename: { 4: "Chapter 2" } });
  });

  it("keep/skip stores only a change from the segment's default", () => {
    const a = applyEdit({}, { op: "segment", start: 0, action: "keep", auto: "skip" });
    expect(a).toEqual({ segment: { 0: "keep" } });
    expect(applyEdit(a, { op: "segment", start: 0, action: "skip", auto: "skip" })).toEqual({});
    const none = {};
    expect(applyEdit(none, { op: "segment", start: 0, action: "skip", auto: "skip" })).toBe(none);
  });

  it("editCount counts every fix", () => {
    expect(editCount({})).toBe(0);
    expect(editCount({ mergeChapter: [1, 2], mergeScene: [3], noSceneSplit: [4], rename: { 5: "a", 6: "b" }, segment: { 0: "keep" } })).toBe(7);
  });
});

describe("edit, undo and Undo all", () => {
  it("records a fix for Undo; a no-op records nothing", () => {
    const s0 = initialState(RULES);
    const s1 = edit(s0, { op: "merge-chapter", start: 8 });
    expect(s1.history).toEqual([{ rules: RULES, edits: {} }]);
    expect(edit(s1, { op: "merge-chapter", start: 8 })).toBe(s1);
    expect(undo(s1).edits).toEqual({});
    expect(undo(s0)).toBe(s0);
  });

  it("Undo all drops every fix in one undoable step (and is a no-op with none)", () => {
    const s0 = initialState(RULES);
    expect(resetEdits(s0)).toBe(s0);
    const s2 = edit(edit(s0, { op: "merge-chapter", start: 8 }), { op: "rename", start: 0, title: "Salt" });
    const reset = resetEdits(s2);
    expect(reset.edits).toEqual({});
    expect(reset.rules).toBe(s2.rules);
    expect(undo(reset).edits).toEqual(s2.edits);
  });

  it(`keeps the last ${HISTORY_LIMIT} steps`, () => {
    let s = initialState(RULES);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) s = edit(s, { op: "rename", start: i, title: `T${i}` });
    expect(s.history).toHaveLength(HISTORY_LIMIT);
    // The oldest five are gone: the earliest kept step already holds renames 0–4.
    expect(editCount(s.history[0].edits)).toBe(5);
  });
});

describe("planFor: the state's edits reach the splitter", () => {
  const read = book(4);
  const rules = detectRules(read, "novel");

  it("is splitPlan with the state's rules and edits", () => {
    const s = edit(initialState(rules), { op: "rename", start: chapterStart(1), title: "Salt" });
    expect(planFor(read, s)).toEqual(splitPlan(read, rules, s.edits));
    expect(planFor(read, s).chapters.map((c) => c.title)).toEqual(["Chapter 1", "Salt", "Chapter 3", "Chapter 4"]);
  });

  it("merge-chapter and scene-split change the outline", () => {
    let s = edit(initialState(rules), { op: "merge-chapter", start: chapterStart(2) });
    expect(planFor(read, s).chapters).toHaveLength(3);
    s = edit(s, { op: "scene-split", start: chapterStart(0), split: false });
    expect(planFor(read, s).chapters[0].scenes).toHaveLength(1);
  });
});

describe("rule pickers", () => {
  const detected: DetectedCounts = {
    headingLevels: [
      { level: 2, count: 30 },
      { level: 1, count: 3 },
    ],
    chapterLines: 0,
    pageBreaks: 12,
    sceneBreaks: 40,
    blankGaps: 0,
  };

  it("Chapters from: heading levels by level with counts, page breaks when found, Don't split last", () => {
    const choices = chapterRuleChoices(detected, { by: "heading", level: 2 });
    expect(choices.map((c) => c.value)).toEqual(["heading:1", "heading:2", "pageBreaks", "none"]);
    expect(choices[1].vars).toEqual({ level: 2, count: 30 });
    expect(choices[2].vars).toEqual({ count: 12 });
  });

  it("always offers the current rule, even when nothing was found for it", () => {
    const empty: DetectedCounts = { headingLevels: [], chapterLines: 0, pageBreaks: 0, sceneBreaks: 0, blankGaps: 0 };
    expect(chapterRuleChoices(empty, { by: "none" }).map((c) => c.value)).toEqual(["none"]);
    expect(chapterRuleChoices(empty, { by: "lines" }).map((c) => c.value)).toEqual(["lines", "none"]);
    expect(chapterRuleChoices(empty, { by: "pageBreaks" }).map((c) => c.value)).toEqual(["pageBreaks", "none"]);
    const h3 = chapterRuleChoices(empty, { by: "heading", level: 3 });
    expect(h3.map((c) => [c.value, c.vars?.count])).toEqual([["heading:3", 0], ["none", undefined]]);
  });

  it("Parts from: only heading levels at or above a heading chapter level", () => {
    expect(actRuleChoices(detected, { by: "heading", level: 1 }, { by: "none" }).map((c) => c.value)).toEqual(["none", "heading:1", "lines"]);
    expect(actRuleChoices(detected, { by: "heading", level: 2 }, { by: "none" }).map((c) => c.value)).toEqual(["none", "heading:1", "heading:2", "lines"]);
    expect(actRuleChoices(detected, { by: "pageBreaks" }, { by: "none" }).map((c) => c.value)).toEqual(["none", "heading:1", "heading:2", "lines"]);
  });
});
