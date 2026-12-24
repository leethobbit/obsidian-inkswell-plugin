/**
 * The import preview's outline rows (import-outline.ts, plan §8.2): order,
 * the fixes each row's ⋯ menu offers, the summary counts, and that the whole
 * loop (edit → re-split → rows) stays quick on a 1,500-chapter source.
 */
import { describe, expect, it } from "vitest";
import { outlineRows, planSummary, sceneRows, type OutlineRow, type RowAction } from "../src/import/import-outline";
import { edit, initialState, planFor } from "../src/import/import-state";
import { detectRules, splitPlan } from "../src/import/split";
import { en } from "../src/i18n/locales/en";
import type { ImportPlan, ReadResult, SplitEdits, SplitRules } from "../src/import/types";
import { H, book, chapterStart, docx, para, prose, sceneBreak } from "./helpers/import-paras";

const plan = (read: ReadResult, rules: Partial<SplitRules> = {}, edits: SplitEdits = {}): ImportPlan =>
  splitPlan(read, { ...detectRules(read, "novel"), ...rules }, edits);

const labels = (actions: RowAction[]) => actions.map((a) => a.label);
const describeRow = (r: OutlineRow) =>
  r.kind === "segment" ? `segment:${r.segment.title}:${r.segment.action}` : r.kind === "act" ? `act:${r.act.title}` : `chapter:${r.chapter.title}`;

/** Front matter, two parts, three chapters and back matter. */
function fullBook(): ReadResult {
  return docx(
    [
      para("Copyright 2026 Jane Roe"), // 0 copyright (skipped)
      para("For my mother, who read everything first.", { breakBefore: "page" }), // 1 other (kept)
      H(1, "Part One"), // 2
      H(2, "Chapter 1"), // 3
      prose(), // 4
      sceneBreak(), // 5
      prose(), // 6
      H(2, "Chapter 2"), // 7
      prose(), // 8
      H(1, "Part Two"), // 9
      H(2, "Chapter 3"), // 10
      prose(), // 11
      H(2, "Epilogue"), // 12
      prose(), // 13
      H(2, "Acknowledgments"), // 14
      prose(), // 15
    ],
    { meta: { creator: "Jane Roe" } }
  );
}

describe("outlineRows: manuscript order", () => {
  it("front matter, then each part before its chapters, then back matter", () => {
    const p = plan(fullBook());
    expect(outlineRows(p, {}).map(describeRow)).toEqual([
      "segment:Copyright:skip",
      "segment:Opening:keep",
      "act:Part One",
      "chapter:Chapter 1",
      "chapter:Chapter 2",
      "act:Part Two",
      "chapter:Chapter 3",
      "chapter:Epilogue",
      "segment:Acknowledgments:skip",
    ]);
  });

  it("kept back matter shows once, as its segment row (it's also in plan.chapters)", () => {
    const p0 = plan(fullBook());
    const ack = p0.segments.find((s) => s.title === "Acknowledgments")!;
    const p = plan(fullBook(), {}, { segment: { [ack.start]: "keep" } });
    expect(p.chapters.map((c) => c.title)).toContain("Acknowledgments");
    const rows = outlineRows(p, {}).map(describeRow);
    expect(rows.filter((r) => r.includes("Acknowledgments"))).toEqual(["segment:Acknowledgments:keep"]);
    expect(rows[rows.length - 1]).toBe("segment:Acknowledgments:keep");
  });

  it("chapter rows carry their index into plan.chapters", () => {
    const p = plan(fullBook());
    const chapters = outlineRows(p, {}).filter((r) => r.kind === "chapter");
    for (const r of chapters) if (r.kind === "chapter") expect(p.chapters[r.index]).toBe(r.chapter);
  });
});

describe("row menus", () => {
  it("a chapter: Rename, Merge into previous (never the first), Don't split into scenes (when it has more than one)", () => {
    const p = plan(book(3));
    const rows = outlineRows(p, {}).filter((r) => r.kind === "chapter");
    expect(labels(rows[0].actions)).toEqual(["import.action.rename", "import.action.dontSplitChapter"]);
    expect(labels(rows[1].actions)).toEqual(["import.action.rename", "import.action.mergeChapter", "import.action.dontSplitChapter"]);
    expect(rows[1].actions[1].edit).toEqual({ op: "merge-chapter", start: chapterStart(1) });
    expect(rows[1].actions[2].edit).toEqual({ op: "scene-split", start: chapterStart(1), split: false });
  });

  it("an unsplit chapter offers Split into scenes again; with scene splitting off, neither shows", () => {
    const read = book(2);
    const edits = { noSceneSplit: [chapterStart(1)] };
    const rows = outlineRows(plan(read, {}, edits), edits).filter((r) => r.kind === "chapter");
    expect(rows[1].actions.map((a) => a.edit)).toContainEqual({ op: "scene-split", start: chapterStart(1), split: true });
    const off = outlineRows(plan(read, { splitScenes: false }), {}).filter((r) => r.kind === "chapter");
    expect(labels(off[1].actions)).toEqual(["import.action.rename", "import.action.mergeChapter"]);
  });

  it("rename carries the automatic title until the row is renamed", () => {
    const read = book(2);
    const auto = outlineRows(plan(read), {}).filter((r) => r.kind === "chapter")[1];
    expect(auto.actions[0].edit).toEqual({ op: "rename", start: chapterStart(1), current: "Chapter 2", auto: "Chapter 2" });
    const edits = { rename: { [chapterStart(1)]: "Salt" } };
    const renamed = outlineRows(plan(read, {}, edits), edits).filter((r) => r.kind === "chapter")[1];
    expect(renamed.actions[0].edit).toEqual({ op: "rename", start: chapterStart(1), current: "Salt" });
  });

  it("an untitled chapter (Don't split) is marked and offers no rename or merge", () => {
    const rows = outlineRows(plan(book(2), { chapters: { by: "none" } }), {});
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.kind === "chapter" && row.untitled).toBe(true);
    expect(labels(row.actions)).not.toContain("import.action.rename");
    expect(labels(row.actions)).not.toContain("import.action.mergeChapter");
  });

  it("segments toggle keep/skip against their default; only kept ones can be renamed", () => {
    const rows = outlineRows(plan(fullBook()), {}).filter((r) => r.kind === "segment");
    const [copyright, opening] = rows;
    expect(copyright.actions.map((a) => a.edit)).toEqual([{ op: "segment", start: 0, action: "keep", auto: "skip" }]);
    expect(labels(opening.actions)).toEqual(["import.action.skip", "import.action.rename"]);
    expect(opening.actions[0].edit).toEqual({ op: "segment", start: 1, action: "skip", auto: "keep" });
  });

  it("parts can be renamed", () => {
    const act = outlineRows(plan(fullBook()), {}).find((r) => r.kind === "act")!;
    expect(act.actions.map((a) => a.edit)).toEqual([{ op: "rename", start: 2, current: "Part One", auto: "Part One" }]);
  });

  it("every label is an English message", () => {
    const p = plan(fullBook());
    const all = [...outlineRows(p, {}).flatMap((r) => r.actions), ...p.chapters.flatMap((_, i) => sceneRows(p, i, {}).flatMap((r) => r.actions))];
    for (const a of all) expect(en[a.label]).toBeTruthy();
  });
});

describe("sceneRows", () => {
  it("every scene can be renamed; all but the first can merge into the one before", () => {
    const p = plan(book(1, 3));
    const rows = sceneRows(p, 0, {});
    expect(rows).toHaveLength(3);
    expect(labels(rows[0].actions)).toEqual(["import.action.rename"]);
    expect(labels(rows[1].actions)).toEqual(["import.action.rename", "import.action.mergeScene"]);
    expect(rows[2].actions[1].edit).toEqual({ op: "merge-scene", start: rows[2].scene.start });
  });

  it("a scene that starts where its chapter does (page-break chapter, no title line) isn't renamed separately", () => {
    const read = docx([prose(), sceneBreak(), prose(), prose(30, { breakBefore: "page" }), prose(), prose(30, { breakBefore: "page" })]);
    const p = plan(read, { chapters: { by: "pageBreaks" } });
    const chapter = p.chapters[1];
    expect(chapter.scenes[0].start).toBe(chapter.start);
    expect(sceneRows(p, 1, {})[0].actions).toEqual([]);
  });

  it("an out-of-range chapter has no rows", () => {
    expect(sceneRows(plan(book(1)), 5, {})).toEqual([]);
  });
});

describe("planSummary", () => {
  it("counts chapters, scenes (with kept front matter), words and the notes the run creates", () => {
    const p = plan(fullBook());
    const scenes = p.opening.length + p.chapters.reduce((n, c) => n + c.scenes.length, 0);
    expect(planSummary(p)).toEqual({ chapters: p.chapters.length, scenes, words: p.words, notes: scenes + 2 });
  });

  it("an untitled chapter is not a chapter (the book is written with none)", () => {
    const p = plan(book(3), { chapters: { by: "none" } });
    expect(planSummary(p).chapters).toBe(0);
    expect(planSummary(p).scenes).toBe(p.chapters[0].scenes.length);
  });
});

describe("a 1,500-chapter source stays responsive (plan §8.2 performance)", () => {
  it("edit → re-split → outline rows in well under a frame budget per step after the first split", () => {
    const read = book(1500, 2, 12);
    let s = initialState(detectRules(read, "novel"));
    const first = planFor(read, s);
    expect(first.chapters).toHaveLength(1500);
    const t0 = performance.now();
    for (let i = 1; i <= 10; i++) {
      s = edit(s, { op: "rename", start: chapterStart(i), title: `Renamed ${i}` });
      outlineRows(planFor(read, s), s.edits);
    }
    const perStep = (performance.now() - t0) / 10;
    const p = planFor(read, s);
    expect(p.chapters[3].title).toBe("Renamed 3");
    // Generous for a slow CI box; locally each step is a few milliseconds.
    expect(perStep).toBeLessThan(250);
  });
});
