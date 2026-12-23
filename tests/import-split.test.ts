import { describe, expect, it } from "vitest";
import { countWords } from "../src/lib/wordcount";
import { readMarkdown } from "../src/import/md-read";
import { detectRules, splitPlan } from "../src/import/split";
import type { ImportPlan, ImportRun, ReadResult, SourcePara, SplitRules } from "../src/import/types";

// --- builders -----------------------------------------------------------------

type Extra = Partial<SourcePara>;
const para = (text: string, extra: Extra = {}): SourcePara => ({
  kind: "para",
  runs: text ? [{ text }] : [],
  role: null,
  empty: !text.replace(/[\s\u00a0]/g, ""),
  ...extra,
});
const H = (level: number, text: string, extra: Extra = {}) => para(text, { level, styleName: `heading ${level}`, ...extra });
const bold = (text: string, extra: Extra = {}) => para(text, { runs: [{ text, bold: true }], ...extra });
const empty = (extra: Extra = {}) => para("", extra);
const border = (): SourcePara => ({ kind: "rule", rule: "border", runs: [], role: null, empty: true });

let seed = 0;
/** A prose paragraph of `n` distinct words. */
const prose = (n = 30, extra: Extra = {}) => {
  const words: string[] = [];
  for (let i = 0; i < n; i++) words.push(`w${(seed++).toString(36)}`);
  return para(`${words.join(" ")}.`, extra);
};

function docx(paras: SourcePara[], extra: Partial<ReadResult> = {}): ReadResult {
  return {
    from: "docx",
    paras,
    notes: new Map(),
    comments: new Map(),
    images: new Map(),
    meta: {},
    omissions: { deletedWords: 0, acceptedInsertions: 0, headerFooterWords: 0, hiddenWords: 0, unsupportedImages: [] },
    ...extra,
  };
}

const novel = (read: ReadResult) => detectRules(read, "novel");
const plan = (read: ReadResult, rules?: Partial<SplitRules>, edits = {}) =>
  splitPlan(read, { ...novel(read), ...rules }, edits);

/** A compact outline for assertions: chapter title → scene titles. */
const outline = (p: ImportPlan) => p.chapters.map((c) => [c.title, c.scenes.map((s) => s.title)]);
const textOf = (r: ReadResult, i: number) =>
  r.paras[i].runs.map((x: ImportRun) => ("text" in x ? x.text : "")).join("");

// --- §6.8 examples --------------------------------------------------------------

describe("plan §6.8 examples", () => {
  it("A. Word manuscript with styles", () => {
    const r = docx([
      para("The Glass Harbor", { role: "title", styleName: "Title" }), // 0
      para("Copyright © 2026 Jane Roe. All rights reserved."), // 1
      H(1, "Prologue"), // 2
      prose(40), // 3
      H(1, "Chapter 1: Salt"), // 4
      para("", { runs: [{ text: "She", italic: true }, { text: " didn't look back at the harbor or the boats." }], empty: false }), // 5
      border(), // 6: Word turned *** into a line
      prose(50), // 7
      H(1, "Acknowledgments"), // 8
      prose(20), // 9
    ]);
    const rules = novel(r);
    expect(rules).toEqual({
      chapters: { by: "heading", level: 1 },
      acts: { by: "none" },
      splitScenes: true,
      blankLineBreaks: false,
      comments: "notes",
    });
    const p = splitPlan(r, rules);
    expect(p.suggestedTitle).toBe("The Glass Harbor");
    expect(outline(p)).toEqual([
      ["Prologue", ["Prologue"]],
      ["Chapter 1: Salt", ["Chapter 1: Salt – 1", "Chapter 1: Salt – 2"]],
    ]);
    expect(p.chapters[1].scenes.map((s) => s.body)).toEqual([[5], [7]]);
    expect(p.chapters[1].scenes[0].firstLine).toBe("She didn't look back at the harbor or the boats.");
    expect(p.segments.map((s) => [s.kind, s.action, s.position, s.start])).toEqual([
      ["title-page", "skip", "front", 0],
      ["copyright", "skip", "front", 1],
      ["back-matter", "skip", "back", 8],
    ]);
    expect(p.segments[2].body).toEqual([8, 9]);
    expect(p.opening).toEqual([]);
    expect(p.detected.sceneBreaks).toBe(1);
    expect(p.detected.headingLevels).toEqual([{ level: 1, count: 3 }]);
    expect(p.words).toBe(40 + 10 + 50);
  });

  it("B. no styles: bold centered chapter lines after page breaks, # breaks", () => {
    const r = docx([
      para("Storm Book", { role: "title" }), // 0
      bold("CHAPTER ONE", { align: "center", breakBefore: "page" }), // 1
      bold("The Storm", { align: "center" }), // 2
      prose(), // 3
      para("#", { align: "center" }), // 4
      prose(), // 5
      bold("CHAPTER TWO", { align: "center", breakBefore: "page" }), // 6
      prose(), // 7
    ]);
    const rules = novel(r);
    expect(rules.chapters).toEqual({ by: "lines" });
    const p = splitPlan(r, rules);
    expect(outline(p)).toEqual([
      ["CHAPTER ONE", ["CHAPTER ONE – 1", "CHAPTER ONE – 2"]],
      ["CHAPTER TWO", ["CHAPTER TWO"]],
    ]);
    // "The Storm" has no heading/Subtitle style: it stays prose, the scene's first line.
    expect(p.chapters[0].scenes[0].body).toEqual([2, 3]);
    expect(p.chapters[0].scenes[0].firstLine.startsWith("The Storm ")).toBe(true);
    expect(p.detected.chapterLines).toBe(2);
    expect(p.detected.pageBreaks).toBe(2);
    // Page breaks are offered, never chosen; picking them works.
    const byPages = splitPlan(r, { ...rules, chapters: { by: "pageBreaks" } });
    expect(byPages.chapters.map((c) => c.title)).toEqual(["CHAPTER ONE", "CHAPTER TWO"]);
  });

  it("C. Google Docs Markdown download: parts → acts, data-URI image", () => {
    const md = [
      "# Book One",
      "",
      "## Chapter 1",
      "",
      "***",
      "",
      "She ran down to the docks before the bells began.",
      "",
      "![][image1]",
      "",
      "## Chapter 2",
      "",
      "The tide was out and the mud stank of salt.",
      "",
      "# Book Two",
      "",
      "## Chapter 3",
      "",
      "Nobody came back for the boats that winter.",
      "",
      "[image1]: <data:image/png;base64,iVBORw0KGgo=>",
      "",
    ].join("\n");
    const r = readMarkdown(md);
    const rules = novel(r);
    expect(rules.acts).toEqual({ by: "heading", level: 1 });
    expect(rules.chapters).toEqual({ by: "heading", level: 2 });
    const p = splitPlan(r, rules);
    expect(p.acts.map((a) => a.title)).toEqual(["Book One", "Book Two"]);
    expect(p.chapters.map((c) => [c.title, c.act])).toEqual([
      ["Chapter 1", 0],
      ["Chapter 2", 0],
      ["Chapter 3", 1],
    ]);
    // The break right under the heading is a chapter-edge break: dropped.
    expect(p.chapters[0].scenes).toHaveLength(1);
    const body = p.chapters[0].scenes[0].body.map((i) => r.paras[i]);
    expect(body.map((x) => x.kind)).toEqual(["para", "image"]);
    expect(body[1].runs).toEqual([{ image: "ref:image1" }]);
    expect(r.images.get("ref:image1")?.name).toBe("image1.png");
    for (const x of r.paras) expect(md.slice(x.src![0], x.src![1])).not.toContain("base64");
  });

  it("D. fanfic chapters pasted into one Doc", () => {
    const r = docx([
      para("Chapter 1: Arrival"), // 0
      para("A/N: thanks for reading!"), // 1
      prose(), // 2
      para("oOo"), // 3
      prose(), // 4
      para("Chapter 2: Rain"), // 5
      prose(), // 6
    ]);
    const asNovel = splitPlan(r, detectRules(r, "novel"));
    expect(outline(asNovel)).toEqual([
      ["Chapter 1: Arrival", ["Chapter 1: Arrival – 1", "Chapter 1: Arrival – 2"]],
      ["Chapter 2: Rain", ["Chapter 2: Rain"]],
    ]);
    expect(asNovel.chapters[0].scenes[0].body).toEqual([1, 2]); // the A/N stays prose

    const serialRules = detectRules(r, "serial");
    expect(serialRules.splitScenes).toBe(false);
    const asSerial = splitPlan(r, serialRules);
    expect(outline(asSerial)).toEqual([
      ["Chapter 1: Arrival", ["Chapter 1: Arrival"]],
      ["Chapter 2: Rain", ["Chapter 2: Rain"]],
    ]);
    // One file per chapter; the `oOo` stays in the prose (rendered as * * *).
    expect(asSerial.chapters[0].scenes[0].body).toEqual([1, 2, 3, 4]);
  });

  it("E. a single Heading 1 (the book's title) above Heading 2 chapters", () => {
    const paras: SourcePara[] = [H(1, "My Novel")];
    for (let k = 1; k <= 30; k++) paras.push(H(2, `Chapter ${k}`), prose(200));
    const r = docx(paras);
    const rules = novel(r);
    expect(rules.chapters).toEqual({ by: "heading", level: 2 });
    const p = splitPlan(r, rules);
    expect(p.chapters).toHaveLength(30);
    expect(p.suggestedTitle).toBe("My Novel");
    expect(p.segments.map((s) => [s.kind, s.action, s.start])).toEqual([["title-page", "skip", 0]]);
    expect(p.flags).toEqual([]);
  });
});

// --- chapter rules --------------------------------------------------------------

describe("chapter level and acts", () => {
  it("a level whose headings are mostly Part N, with a deeper level, gives acts + chapters", () => {
    const r = docx([
      H(1, "Part One"), H(2, "Chapter 1"), prose(), H(2, "Chapter 2"), prose(),
      H(1, "Part Two"), H(2, "Chapter 3"), prose(),
    ]);
    const p = plan(r);
    expect(p.rules.acts).toEqual({ by: "heading", level: 1 });
    expect(p.acts).toEqual([{ start: 0, title: "Part One" }, { start: 5, title: "Part Two" }]);
    expect(p.chapters.map((c) => c.act)).toEqual([0, 0, 1]);
  });

  it("Part headings at the chapter level are acts; the rest stay chapters", () => {
    const r = docx([
      H(1, "Part One"), H(1, "Chapter 1"), prose(), H(1, "Chapter 2"), prose(),
      H(1, "Part Two"), H(1, "Chapter 3"), prose(),
    ]);
    const p = plan(r);
    expect(p.rules.acts).toEqual({ by: "heading", level: 1 });
    expect(p.rules.chapters).toEqual({ by: "heading", level: 1 });
    expect(p.acts.map((a) => a.title)).toEqual(["Part One", "Part Two"]);
    expect(p.chapters.map((c) => [c.title, c.act])).toEqual([["Chapter 1", 0], ["Chapter 2", 0], ["Chapter 3", 1]]);
  });

  it("an epigraph under an act heading becomes a chapter titled like the act", () => {
    const r = docx([
      H(1, "Part One"), prose(12), H(2, "Chapter 1"), prose(), H(2, "Chapter 2"), prose(),
      H(1, "Part Two"), H(2, "Chapter 3"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters.map((c) => [c.title, c.act, c.start])).toEqual([
      ["Part One", 0, 0], ["Chapter 1", 0, 2], ["Chapter 2", 0, 4], ["Chapter 3", 1, 7],
    ]);
    expect(p.chapters[0].scenes[0].body).toEqual([1]);
  });

  it("a non-part heading at the act level holding no chapter is a chapter (Epilogue as Heading 1)", () => {
    const r = docx([
      H(1, "Part One"), H(2, "Chapter 1"), prose(), H(2, "Chapter 2"), prose(),
      H(1, "Part Two"), H(2, "Chapter 3"), prose(),
      H(1, "Epilogue"), prose(),
    ]);
    const p = plan(r);
    expect(p.acts.map((a) => a.title)).toEqual(["Part One", "Part Two"]);
    expect(p.chapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3", "Epilogue"]);
  });

  it("front/back-matter headings don't decide the chapter level", () => {
    const paras: SourcePara[] = [H(1, "Contents"), para("Chapter 1 ... 1"), para("Chapter 2 ... 9"), para("Chapter 3 ... 20")];
    for (let k = 1; k <= 3; k++) paras.push(H(2, `Chapter ${k}`), prose());
    paras.push(H(1, "Acknowledgments"), prose());
    const p = plan(docx(paras));
    expect(p.rules.chapters).toEqual({ by: "heading", level: 2 });
    expect(p.chapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(p.segments.map((s) => [s.kind, s.action])).toEqual([["contents", "skip"], ["back-matter", "skip"]]);
  });

  it("Title and TOC paragraphs and break-text headings are never chapters", () => {
    const r = docx([
      para("Book", { role: "title", level: 1 }),
      para("Chapter 1", { role: "toc", level: 1 }),
      H(1, "Chapter 1"), prose(), H(3, "* * *"), prose(),
      H(1, "Chapter 2"), prose(), H(3, "* * *"), prose(),
    ]);
    const p = plan(r);
    expect(p.detected.headingLevels).toEqual([{ level: 1, count: 2 }]);
    expect(outline(p)).toEqual([
      ["Chapter 1", ["Chapter 1 – 1", "Chapter 1 – 2"]],
      ["Chapter 2", ["Chapter 2 – 1", "Chapter 2 – 2"]],
    ]);
  });

  it("subtitles: a heading one level deeper, or the Subtitle style, right under the chapter heading", () => {
    const r = docx([
      H(1, "CHAPTER ONE"), H(2, "The Storm"), prose(),
      H(1, "Chapter 2."), para("Salt", { role: "subtitle" }), prose(),
      H(1, "Chapter 3"), prose(), H(2, "Not a subtitle"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters.map((c) => c.title)).toEqual(["CHAPTER ONE: The Storm", "Chapter 2. Salt", "Chapter 3"]);
    // A heading one level down that isn't a subtitle starts a titled scene.
    expect(p.chapters[2].scenes.map((s) => s.title)).toEqual(["Chapter 3 – 1", "Not a subtitle"]);
    expect(p.chapters[2].scenes[1].start).toBe(8);
    expect(p.chapters[2].scenes[1].body).toEqual([9]);
  });

  it("subtitles in chapter-line mode come from the Subtitle style only", () => {
    const r = docx([
      para("Chapter 1"), para("The Storm", { role: "subtitle" }), prose(),
      para("Chapter 2"), prose(),
    ]);
    expect(plan(r).chapters.map((c) => c.title)).toEqual(["Chapter 1: The Storm", "Chapter 2"]);
  });
});

describe("chapter lines (sequence rule)", () => {
  it("needs a climbing sequence: a stray 'Chapter 3' line in prose stays prose", () => {
    const r = docx([
      para("Chapter 1"), prose(), para("Chapter 3 was the worst."), prose(),
      para("Chapter 2"), prose(), para("Chapter 3"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters.map((c) => c.start)).toEqual([0, 4, 6]);
    expect(p.chapters[0].scenes[0].body).toEqual([1, 2, 3]);
  });

  it("tolerates a missing chapter number (a deleted chapter) and Prologue/Epilogue anywhere", () => {
    const r = docx([
      para("Prologue"), prose(),
      para("Chapter 1"), prose(), para("Chapter 2"), prose(), para("Chapter 4"), prose(),
      para("Interlude"), prose(),
      para("Chapter 5"), prose(), para("Epilogue"), prose(),
    ]);
    expect(plan(r).chapters.map((c) => c.title)).toEqual([
      "Prologue", "Chapter 1", "Chapter 2", "Chapter 4", "Interlude", "Chapter 5", "Epilogue",
    ]);
  });

  it("numbering may restart after a part line; part lines become acts", () => {
    const r = docx([
      para("PART ONE"), para("Chapter 1"), prose(), para("Chapter 2"), prose(),
      para("PART TWO"), para("Chapter 1"), prose(), para("Chapter 2"), prose(),
    ]);
    const rules = novel(r);
    expect(rules).toMatchObject({ chapters: { by: "lines" }, acts: { by: "lines" } });
    const p = splitPlan(r, rules);
    expect(p.acts.map((a) => a.title)).toEqual(["PART ONE", "PART TWO"]);
    expect(p.chapters.map((c) => [c.title, c.act])).toEqual([
      ["Chapter 1", 0], ["Chapter 2", 0], ["Chapter 1", 1], ["Chapter 2", 1],
    ]);
  });

  it("a table of contents listing the chapters never wins over the chapters", () => {
    const r = docx([
      para("Contents"), para("Chapter 1: Salt"), para("Chapter 2: Rain"), para("Chapter 3: Ash"),
      para("Chapter 1: Salt"), prose(), para("Chapter 2: Rain"), prose(), para("Chapter 3: Ash"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters.map((c) => c.start)).toEqual([4, 6, 8]);
    expect(p.segments.map((s) => [s.kind, s.action])).toEqual([["contents", "skip"]]);
  });

  it("bare numerals count only when centered, bold or after a page break", () => {
    const r = docx([
      para("1", { align: "center" }), prose(), bold("2"), prose(),
      para("3", { breakBefore: "page" }), prose(),
      para("4"), prose(),
    ]);
    const p = plan(r);
    expect(p.rules.chapters).toEqual({ by: "lines" });
    expect(p.chapters.map((c) => c.title)).toEqual(["1", "2", "3"]);
    expect(p.chapters[2].scenes[0].body).toEqual([5, 6, 7]); // the plain "4" is prose
  });

  it("long lines (over 10 words) are prose even when they start like a chapter line", () => {
    const r = docx([para("Chapter 1"), prose(), para("Chapter 2: and then there were far too many words in this line"), prose()]);
    expect(novel(r).chapters).toEqual({ by: "lines" });
    expect(plan(r).chapters).toHaveLength(1);
  });

  it("CJK chapter lines count characters, not words", () => {
    const r = docx([
      para("第一章 彼女が最後に見た星空の色について"), prose(), para("第二章 雨"), prose(),
    ]);
    expect(plan(r).chapters.map((c) => c.title)).toEqual(["第一章 彼女が最後に見た星空の色について", "第二章 雨"]);
  });
});

describe("page breaks and none", () => {
  it("page breaks are never chosen automatically", () => {
    const r = docx([prose(), prose(30, { breakBefore: "page" }), prose(30, { breakBefore: "page" })]);
    const rules = novel(r);
    expect(rules.chapters).toEqual({ by: "none" });
    expect(splitPlan(r, rules).detected.pageBreaks).toBe(2);
  });

  it("split at page breaks: a short first line is the title, else 'Chapter N'", () => {
    const r = docx([
      para("The Glass Harbor", { role: "title" }), // 0: title page, skipped
      para("The Storm", { breakBefore: "page" }), prose(), // 1-2
      prose(40, { breakBefore: "page" }), prose(), // 3-4: no title line
      empty({ breakBefore: "page" }), para("Rain"), prose(), // 5-7
    ]);
    const p = plan(r, { chapters: { by: "pageBreaks" } });
    expect(p.chapters.map((c) => [c.title, c.start])).toEqual([["The Storm", 1], ["Chapter 2", 3], ["Rain", 6]]);
    expect(p.chapters[1].scenes[0].body).toEqual([3, 4]);
    expect(p.segments.map((s) => s.kind)).toEqual(["title-page"]);
  });

  it("none: one chapterless run, scenes named after the book", () => {
    const r = docx([prose(), para("* * *"), prose()], { meta: { title: "Short Story" } });
    const p = plan(r);
    expect(p.rules.chapters).toEqual({ by: "none" });
    expect(p.chapters).toHaveLength(1);
    expect(p.chapters[0].title).toBe("");
    expect(p.chapters[0].scenes.map((s) => s.title)).toEqual(["Short Story – 1", "Short Story – 2"]);
    expect(p.suggestedTitle).toBe("Short Story");
  });

  it("none: leading copyright/title chunks are skipped, the rest is the book", () => {
    const r = docx([
      para("Short Story", { role: "title" }),
      para("Copyright 2026 Jane Roe", { breakBefore: "page" }),
      prose(40, { breakBefore: "page" }), prose(),
    ]);
    const p = plan(r);
    expect(p.segments.map((s) => s.kind)).toEqual(["title-page", "copyright"]);
    expect(p.chapters[0].start).toBe(2);
    expect(p.chapters[0].scenes[0].title).toBe("Short Story");
  });

  it("a heading rule that finds no heading falls back to one chapterless run", () => {
    const r = docx([prose(), prose()]);
    const p = plan(r, { chapters: { by: "heading", level: 3 } });
    expect(p.chapters).toHaveLength(1);
    expect(p.chapters[0].title).toBe("");
  });
});

// --- scenes ---------------------------------------------------------------------

describe("scenes (plan §6.3)", () => {
  it("breaks at a chapter's start and end are dropped; adjacent breaks merge", () => {
    const r = docx([
      H(1, "Chapter 1"), para("***"), prose(), border(), empty(), para("§"), prose(), para("❦"),
      H(1, "Chapter 2"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters[0].scenes.map((s) => s.body)).toEqual([[2], [6]]);
    expect(p.droppedEmptyScenes).toBe(0);
  });

  it("scenes with no words are dropped and counted", () => {
    const r = docx([H(1, "Chapter 1"), prose(), para("***"), para("—"), para("·······"), para("***"), prose(), H(1, "Chapter 2"), prose()]);
    // "—" and "·······" are break text too, so they merge into one break.
    expect(plan(r).chapters[0].scenes).toHaveLength(2);
    const r2 = docx([H(1, "Chapter 1"), prose(), para("***"), para("..."), para("***"), prose(), H(1, "Chapter 2"), prose()]);
    const p2 = plan(r2);
    expect(p2.chapters[0].scenes.map((s) => s.body)).toEqual([[1], [5]]);
    expect(p2.droppedEmptyScenes).toBe(1);
  });

  it("an image-only scene is kept (an illustration has no words but is content)", () => {
    const img: SourcePara = { kind: "image", runs: [{ image: "rId5" }], role: null, empty: false };
    const r = docx([H(1, "Chapter 1"), prose(), para("***"), img, para("***"), prose(), H(1, "Chapter 2"), prose()]);
    expect(plan(r).chapters[0].scenes.map((s) => s.body)).toEqual([[1], [3], [5]]);
  });

  it("an empty chapter keeps one empty placeholder scene", () => {
    const r = docx([H(1, "Chapter 1"), prose(), H(1, "Chapter 2"), H(1, "Chapter 3"), prose()]);
    const p = plan(r);
    expect(p.chapters[1].scenes).toEqual([
      { start: 2, title: "Chapter 2", body: [], words: 0, firstLine: "", flags: [] },
    ]);
    expect(p.chapters[1].flags).toContain("very-short");
  });

  it("with scene splitting off, breaks stay in the prose (except at the edges)", () => {
    const r = docx([H(1, "Chapter 1"), para("***"), prose(), para("#"), para("***"), prose(), border(), H(1, "Chapter 2"), prose()]);
    const p = plan(r, { splitScenes: false });
    expect(p.chapters[0].scenes.map((s) => s.body)).toEqual([[2, 3, 5]]);
  });

  it("scene headings stay prose when scenes aren't split", () => {
    const r = docx([H(1, "Chapter 1"), prose(), H(2, "Later"), prose(), H(1, "Chapter 2"), prose()]);
    expect(plan(r, { splitScenes: false }).chapters[0].scenes[0].body).toEqual([1, 2, 3]);
  });

  it("blank-line gaps split only when asked, and are counted", () => {
    const r = docx([H(1, "Chapter 1"), prose(), empty(), empty(), prose(), empty(), prose(), H(1, "Chapter 2"), prose()]);
    expect(plan(r).detected.blankGaps).toBe(1);
    expect(plan(r).chapters[0].scenes).toHaveLength(1);
    expect(plan(r, { blankLineBreaks: true }).chapters[0].scenes.map((s) => s.body)).toEqual([[1], [4, 6]]);
  });

  it("a scene heading after a break starts the scene with that title", () => {
    const r = docx([H(1, "Chapter 1"), prose(), para("***"), H(2, "Night"), prose(), H(1, "Chapter 2"), prose()]);
    const p = plan(r);
    expect(p.chapters[0].scenes.map((s) => [s.title, s.start, s.body])).toEqual([
      ["Chapter 1 – 1", 1, [1]],
      ["Night", 3, [4]],
    ]);
  });
});

// --- front and back matter -----------------------------------------------------

describe("front and back matter (plan §6.4)", () => {
  const book = (front: SourcePara[], back: SourcePara[] = []) =>
    docx([...front, H(1, "Chapter 1"), prose(), H(1, "Chapter 2"), prose(), ...back], { meta: { title: "Glass", creator: "Jane Roe" } });

  it("classifies contents, copyright, title page and other", () => {
    const r = book([
      para("Glass"), para("Jane Roe"), // title page (≤ 40 words, title/author)
      para("Copyright 2026 Jane Roe", { breakBefore: "page" }), // copyright
      para("Contents", { breakBefore: "page" }), para("Chapter 1 1"), para("Chapter 2 7"), para("Afterword 12"), // contents
      para("For my mother, who read everything first.", { breakBefore: "page" }), // other
    ]);
    const p = plan(r);
    expect(p.segments.map((s) => [s.kind, s.action, s.title])).toEqual([
      ["title-page", "skip", "Title page"],
      ["copyright", "skip", "Copyright"],
      ["contents", "skip", "Contents"],
      ["other", "keep", "Opening"],
    ]);
    expect(p.opening.map((s) => [s.title, s.body, s.start])).toEqual([["Opening", [7], 7]]);
    expect(p.words).toBe(countWords("For my mother, who read everything first.") + p.chapters[0].words + p.chapters[1].words);
  });

  it("TOC paragraphs (TOC styles/field) are contents", () => {
    const p = plan(book([para("Chapter 1", { role: "toc" }), para("Chapter 2", { role: "toc" })]));
    expect(p.segments.map((s) => s.kind)).toEqual(["contents"]);
  });

  it("a front segment opening with a heading takes it as its title", () => {
    const p = plan(book([H(2, "Dedication"), para("For Sam.")]));
    expect(p.segments.map((s) => [s.kind, s.title, s.action])).toEqual([["other", "Dedication", "keep"]]);
    expect(p.opening.map((s) => [s.title, s.body])).toEqual([["Dedication", [1]]]);
  });

  it("segment edits flip keep/skip", () => {
    const r = book([para("Copyright 2026 Jane Roe"), para("For Sam.", { breakBefore: "page" })]);
    const p = plan(r, {}, { segment: { 0: "keep", 1: "skip" } });
    expect(p.segments.map((s) => s.action)).toEqual(["keep", "skip"]);
    expect(p.opening.map((s) => [s.title, s.start])).toEqual([["Copyright", 0]]);
  });

  it("trailing Acknowledgments / About the Author / Also by are skipped; Epilogue and Afterword are kept", () => {
    const r = book([], [
      H(1, "Epilogue"), prose(), H(1, "Afterword"), prose(),
      H(1, "Acknowledgments"), prose(), H(1, "About the Author"), prose(), H(1, "Also by Jane Roe"), prose(),
    ]);
    const p = plan(r);
    expect(p.chapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Epilogue", "Afterword"]);
    expect(p.segments.map((s) => [s.title, s.action])).toEqual([
      ["Acknowledgments", "skip"], ["About the Author", "skip"], ["Also by Jane Roe", "skip"],
    ]);
    const kept = plan(r, {}, { segment: { [p.segments[1].start]: "keep" } });
    expect(kept.chapters.map((c) => c.title)).toContain("About the Author");
    expect(kept.segments[1].action).toBe("keep");
  });
});

// --- titles, words, comments ----------------------------------------------------

describe("titles and words", () => {
  it("scene titles: heading, else the chapter's title when alone, else '<chapter> – n' (en dash)", () => {
    const r = docx([
      H(1, "Salt"), prose(),
      H(1, "Rain"), prose(), para("***"), prose(), para("***"), H(2, "Ash"), prose(),
    ]);
    expect(outline(plan(r))).toEqual([["Salt", ["Salt"]], ["Rain", ["Rain – 1", "Rain – 2", "Ash"]]]);
  });

  it("word counts are Inkswell's own counter, comments included only as notes", () => {
    const r = docx(
      [
        H(1, "Chapter 1"),
        para("", { runs: [{ text: "It was “dark” — and 3,000 ships’ bells rang" }, { comment: "c1" }, { note: "f1" }], empty: false }),
        H(1, "Chapter 2"),
        prose(5),
      ],
      {
        comments: new Map([["c1", { author: "Ed", text: "check this date" }]]),
        notes: new Map([["f1", [[{ text: "A footnote here." }]]]]),
      }
    );
    const base = countWords("It was “dark” — and 3,000 ships’ bells rang") + countWords("A footnote here.");
    expect(plan(r).chapters[0].words).toBe(base + 1 + 3);
    expect(plan(r, { comments: "omit" }).chapters[0].words).toBe(base);
  });

  it("Markdown words count the exact source slice", () => {
    const md = "# Chapter 1\n\nShe said *no* and [[left]] — `code` %%hidden%%.\n\n# Chapter 2\n\nMore here.\n";
    const r = readMarkdown(md);
    const p = plan(r);
    expect(p.chapters[0].words).toBe(countWords("She said *no* and [[left]] — `code` %%hidden%%."));
  });

  it("firstLine is the first ~80 characters of prose", () => {
    const long = "word ".repeat(40).trim();
    const p = plan(docx([H(1, "One"), para(long), H(1, "Two"), prose()]));
    expect(p.chapters[0].scenes[0].firstLine).toBe(`${long.slice(0, 80).trimEnd()}…`);
  });
});

// --- edits ----------------------------------------------------------------------

describe("edits (keyed to paragraph indexes)", () => {
  const r = docx([
    H(1, "Chapter 1"), prose(), // 0-1
    H(1, "Chapter 2"), prose(), para("***"), prose(), // 2-5
    H(1, "Chapter 3"), prose(), // 6-7
  ]);

  it("mergeChapter: the heading becomes prose in the previous chapter and starts a scene", () => {
    const p = plan(r, {}, { mergeChapter: [2] });
    expect(p.chapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 3"]);
    expect(p.chapters[0].scenes.map((s) => [s.start, s.body])).toEqual([[1, [1]], [2, [2, 3]], [5, [5]]]);
    expect(p.chapters[0].scenes.map((s) => s.title)).toEqual(["Chapter 1 – 1", "Chapter 1 – 2", "Chapter 1 – 3"]);
  });

  it("mergeChapter on the first chapter does nothing", () => {
    expect(plan(r, {}, { mergeChapter: [0] }).chapters).toHaveLength(3);
  });

  it("mergeScene: the break stays as prose and the scenes join", () => {
    const p = plan(r, {}, { mergeScene: [5] });
    expect(p.chapters[1].scenes.map((s) => s.body)).toEqual([[3, 4, 5]]);
    expect(p.chapters[1].scenes[0].title).toBe("Chapter 2");
  });

  it("noSceneSplit: one scene for that chapter only", () => {
    const r2 = docx([...r.paras, para("***"), prose()]);
    const p = plan(r2, {}, { noSceneSplit: [2] });
    expect(p.chapters[1].scenes).toHaveLength(1);
    expect(p.chapters[2].scenes).toHaveLength(2);
  });

  it("rename: chapters, scenes and acts by start index; scene titles follow a renamed chapter", () => {
    const p = plan(r, {}, { rename: { 2: "Rain", 5: "Night" } });
    expect(outline(p)).toEqual([
      ["Chapter 1", ["Chapter 1"]],
      ["Rain", ["Rain – 1", "Night"]],
      ["Chapter 3", ["Chapter 3"]],
    ]);
  });

  it("a merge then rename of the joined scene works off the same indexes", () => {
    const p = plan(r, {}, { mergeChapter: [6], rename: { 6: "Coda" } });
    expect(p.chapters[1].scenes.map((s) => s.title)).toEqual(["Chapter 2 – 1", "Chapter 2 – 2", "Coda"]);
    expect(textOf(r, p.chapters[1].scenes[2].body[0])).toBe("Chapter 3");
  });
});

// --- flags ----------------------------------------------------------------------

describe("sanity flags (never auto-fixed)", () => {
  it("short median, very long, first chapter heavy", () => {
    const short = docx([H(1, "A"), prose(20), H(1, "B"), prose(20), H(1, "C"), prose(20)]);
    expect(plan(short).flags).toEqual(["short-median"]);
    const paras: SourcePara[] = [H(1, "A"), prose(3000)];
    for (const t of ["B", "C", "D", "E"]) paras.push(H(1, t), prose(300));
    paras.push(H(1, "F"), prose(1500));
    const p = plan(docx(paras));
    expect(p.flags).toContain("first-chapter-heavy");
    expect(p.chapters[0].flags).toEqual(expect.arrayContaining(["very-long", "first-chapter-heavy"]));
    expect(p.chapters[5].flags).toEqual(["very-long"]);
    expect(p.chapters[1].flags).toEqual([]);
  });

  it("a chapter whose text looks like a table of contents", () => {
    const r = docx([
      H(1, "Contents list"), para("Salt 1"), para("Rain 7"), para("Ash 19"),
      H(1, "Chapter 1"), prose(200), H(1, "Chapter 2"), prose(200),
    ]);
    const p = plan(r);
    expect(p.chapters[0].flags).toContain("looks-like-toc");
    expect(p.flags).toContain("looks-like-toc");
  });

  it("very short scenes in a multi-scene chapter", () => {
    const p = plan(docx([H(1, "A"), prose(200), para("***"), prose(5), H(1, "B"), prose(200)]));
    expect(p.chapters[0].scenes.map((s) => s.flags)).toEqual([[], ["very-short"]]);
  });
});

// --- invariants and scale -------------------------------------------------------

describe("invariants", () => {
  it("never drops prose: every non-blank, non-break paragraph lands in exactly one place", () => {
    const r = docx([
      para("Glass", { role: "title" }), para("Copyright 2026"), para("For Sam.", { breakBefore: "page" }),
      H(1, "Part One"), prose(10), H(2, "Chapter 1"), H(3, "Sub"), prose(), para("***"), H(3, "Scene"), prose(),
      H(2, "Chapter 2"), prose(), empty(), empty(), prose(),
      H(1, "Part Two"), H(2, "Chapter 3"), prose(), H(2, "Acknowledgments"), prose(),
    ]);
    const p = plan(r);
    const placed = new Map<number, number>();
    const add = (i: number) => placed.set(i, (placed.get(i) ?? 0) + 1);
    p.opening.forEach((s) => s.body.forEach(add));
    p.chapters.forEach((c) => c.scenes.forEach((s) => s.body.forEach(add)));
    p.segments.filter((s) => s.action === "skip").forEach((s) => s.body.forEach(add));
    const titles = new Set<number>([
      ...p.acts.map((a) => a.start),
      ...p.chapters.map((c) => c.start),
      ...p.chapters.flatMap((c) => c.scenes.map((s) => s.start)),
      6, // "Sub": the subtitle of Chapter 1
    ]);
    r.paras.forEach((x, i) => {
      const structure = x.empty || x.kind === "rule" || ["***"].includes(textOf(r, i));
      if (structure) return;
      if (titles.has(i) && !placed.has(i)) return;
      expect([i, placed.get(i)]).toEqual([i, 1]);
    });
  });

  it("detectRules and splitPlan are pure: re-splitting gives equal plans", () => {
    const r = docx([H(1, "A"), prose(), para("***"), prose(), H(1, "B"), prose()]);
    expect(plan(r)).toEqual(plan(r));
  });
});

describe("scale (plan §9: re-split of 1,500 chapters ≤ 150 ms target)", () => {
  it("re-splits a 1,500-chapter plan well within 1 s", () => {
    const paras: SourcePara[] = [para("Big Serial", { role: "title" })];
    for (let k = 1; k <= 1500; k++) {
      paras.push(para(`Chapter ${k}: Title ${k}`, { breakBefore: "page" }));
      for (let s = 0; s < 3; s++) {
        if (s) paras.push(para("* * *"));
        for (let q = 0; q < 4; q++) paras.push(prose(30));
      }
    }
    const r = docx(paras);
    const t0 = performance.now();
    const rules = detectRules(r, "serial");
    let p = splitPlan(r, rules);
    const first = performance.now() - t0;
    expect(p.chapters).toHaveLength(1500);
    const t1 = performance.now();
    p = splitPlan(r, { ...rules, splitScenes: true });
    p = splitPlan(r, { ...rules, splitScenes: true }, { mergeChapter: [2], rename: { 1: "One" } });
    const resplit = (performance.now() - t1) / 2;
    expect(p.chapters[0].scenes).toHaveLength(3);
    // Reported in the session handoff; the bound is generous so CI never flakes.
    console.log(`1,500 chapters / ${paras.length} paragraphs: first split ${first.toFixed(0)} ms, re-split ${resplit.toFixed(0)} ms`);
    expect(resplit).toBeLessThan(1000);
  });
});
