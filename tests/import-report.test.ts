/**
 * What the import dialog reports (import-report.ts, plan §8.2 "The report",
 * §7 D7/D9): before the run, from the source and the plan; after it, from
 * the result and the Import notes it wrote.
 */
import { describe, expect, it } from "vitest";
import type { ImportResult } from "../src/import/import-io";
import {
  REFUSAL_KEYS,
  finalReport,
  hasTrackedChanges,
  imagesToCopy,
  markersInSource,
  previewReport,
  refusalLine,
  type ReportLine,
} from "../src/import/import-report";
import { detectRules, splitPlan } from "../src/import/split";
import type { ImportNotesParts, ImportNotesSection } from "../src/import/to-markdown";
import type { ImportPlan, ReadImage, ReadResult, SplitRules } from "../src/import/types";
import { markerSet } from "../src/lib/placeholders";
import { en } from "../src/i18n/locales/en";
import { H, docx, para, prose } from "./helpers/import-paras";

const plan = (read: ReadResult, rules: Partial<SplitRules> = {}): ImportPlan => splitPlan(read, { ...detectRules(read, "novel"), ...rules });
const img = (name: string): ReadImage => ({ name, mime: "image/png", data: new Uint8Array([1, 2, 3]) });
const imagePara = (key: string, extra = {}) => para("", { kind: "image", runs: [{ image: key }], empty: false, ...extra });

const keyOf = (l: ReportLine) => ("key" in l ? l.key : l.plural);
const find = (lines: ReportLine[], key: string) => lines.find((l) => keyOf(l) === key);

function chapters(...extra: ReturnType<typeof para>[]): ReturnType<typeof para>[] {
  return [H(1, "Chapter 1"), prose(), ...extra, H(1, "Chapter 2"), prose()];
}

describe("imagesToCopy", () => {
  it("counts each distinct image the text shows, in paragraphs and tables", () => {
    const read = docx(
      chapters(
        imagePara("a"),
        para("x", { runs: [{ text: "see " }, { image: "b" }, { image: "a" }] }),
        para("", { kind: "table", runs: [], empty: false, rows: [[[{ image: "c" }]]] })
      ),
      { images: new Map([["a", img("a.png")], ["b", img("b.png")], ["c", img("c.png")]]) }
    );
    expect(imagesToCopy(read)).toBe(3);
  });

  it("leaves out an ornament used as a scene break, and an image the reader couldn't keep", () => {
    const read = docx(chapters(imagePara("orn", { kind: "rule", rule: "ornament" }), prose(), imagePara("emf")), {
      images: new Map([["orn", img("orn.png")]]),
    });
    expect(imagesToCopy(read)).toBe(0);
  });
});

describe("markersInSource (D9: compile leaves these out)", () => {
  it("counts to-do markers in the prose, with the writer's own keywords", () => {
    const read = docx(chapters(para("He left. [TODO: fix the timeline] Then [NOTE] and [CHECK: date]."), para("[not a marker]")));
    expect(markersInSource(read)).toBe(2);
    const custom = markerSet({ added: [{ id: "mk-1", label: "Check", keyword: "CHECK" }] });
    expect(markersInSource(read, custom)).toBe(3);
  });

  it("remembers the count per source and marker set", () => {
    const read = docx(chapters(para("[TODO]")));
    expect(markersInSource(read)).toBe(1);
    read.paras.push(para("[TODO] [TODO]"));
    // Same source, same set: the cached count (a source never changes after reading).
    expect(markersInSource(read)).toBe(1);
    const custom = markerSet({ added: [{ id: "mk-2", label: "Fix", keyword: "FIX" }] });
    expect(markersInSource(read, custom)).toBe(3);
  });
});

describe("previewReport: what won't simply become prose", () => {
  it("is empty for a plain manuscript", () => {
    const read = docx(chapters());
    expect(previewReport(read, plan(read))).toEqual([]);
  });

  it("lists skipped sections by title, comments, tracked changes, header/footer, hidden text, images, empty scenes and markers", () => {
    const read = docx([para("Copyright 2026 Jane Roe"), ...chapters(imagePara("a"), para("[TODO]"))], {
      comments: new Map([
        ["1", { text: "Tighten this." }],
        ["2", { text: "Cut?" }],
      ]),
      images: new Map([["a", img("a.png")]]),
      omissions: { deletedWords: 12, acceptedInsertions: 3, headerFooterWords: 40, hiddenWords: 5, unsupportedImages: ["word/media/image9.emf"] },
    });
    const p = plan(read);
    const lines = previewReport(read, p);
    expect(lines.map(keyOf)).toEqual([
      "import.report.skipped",
      "import.report.commentsNotes",
      "import.report.insertions",
      "import.report.deletedWords",
      "import.report.headerFooter",
      "import.report.hidden",
      "import.report.unsupportedImages",
      "import.report.images",
      "import.report.markers",
    ]);
    expect(find(lines, "import.report.skipped")).toMatchObject({ count: 1, vars: { titles: "Copyright" } });
    expect(find(lines, "import.report.commentsNotes")).toMatchObject({ count: 2 });
    expect(find(lines, "import.report.deletedWords")).toMatchObject({ count: 12 });
    expect(find(lines, "import.report.unsupportedImages")).toMatchObject({ count: 1, vars: { names: "word/media/image9.emf" } });
    expect(hasTrackedChanges(read)).toBe(true);
  });

  it("follows the comments choice", () => {
    const read = docx(chapters(), { comments: new Map([["1", { text: "x" }]]) });
    expect(previewReport(read, plan(read, { comments: "omit" })).map(keyOf)).toEqual(["import.report.commentsOmitted"]);
  });

  it("counts scenes dropped for having no words", () => {
    const read = docx(chapters());
    const p = { ...plan(read), droppedEmptyScenes: 2 };
    expect(find(previewReport(read, p), "import.report.emptyScenes")).toMatchObject({ count: 2 });
  });

  it("no tracked changes, no warning", () => {
    expect(hasTrackedChanges(docx(chapters()))).toBe(false);
  });
});

const section = (kind: ImportNotesSection["kind"]): ImportNotesSection => ({ level: kind === "on-heading" ? 3 : 2, kind, heading: "h", markdown: "m" });
const notes = (...kinds: ImportNotesSection["kind"][]): ImportNotesParts => ({ header: "", sections: kinds.map(section) });
const created = (images = 0): ImportResult => ({
  kind: "created",
  index: "Writing/B/B.md",
  folder: "Writing/B",
  scenes: 4,
  chapters: 2,
  images,
  words: 100,
  created: [],
});

describe("finalReport", () => {
  const read = docx(chapters());
  const p = plan(read);

  it("created: images copied, Import notes' sections by kind, and a warning for unplaced text", () => {
    const lines = finalReport(created(3), read, p, notes("skipped", "skipped", "on-headings", "on-heading", "on-heading", "on-heading", "unplaced"));
    expect(lines.map(keyOf)).toEqual(["import.done.images", "import.done.skipped", "import.done.onHeadings", "import.done.unplaced"]);
    expect(find(lines, "import.done.skipped")).toMatchObject({ count: 2 });
    expect(find(lines, "import.done.onHeadings")).toMatchObject({ count: 3 });
    expect(find(lines, "import.done.unplaced")?.tone).toBe("warn");
  });

  it("created with nothing unusual: no lines", () => {
    expect(finalReport(created(), read, p, notes())).toEqual([]);
  });

  it("created: comments and the reader's omissions are repeated", () => {
    const r = docx(chapters(), { comments: new Map([["1", { text: "x" }]]), omissions: { deletedWords: 0, acceptedInsertions: 0, headerFooterWords: 9, hiddenWords: 0, unsupportedImages: [] } });
    expect(finalReport(created(), r, plan(r), notes()).map(keyOf)).toEqual(["import.report.commentsNotes", "import.report.headerFooter"]);
  });

  it("cancelled: how much went to the trash, and a warning naming anything left behind", () => {
    const lines = finalReport({ kind: "cancelled", trashed: ["a", "b"], left: ["Writing/B/x.md"] }, read, p, null);
    expect(lines).toEqual([
      { plural: "import.done.trashed", count: 2, tone: "info" },
      { plural: "import.done.left", count: 1, vars: { paths: "Writing/B/x.md" }, tone: "warn" },
    ]);
  });

  it("failed: the error's message first", () => {
    const lines = finalReport({ kind: "failed", error: new Error("disk full"), trashed: ["a"], left: [] }, read, p, null);
    expect(lines[0]).toEqual({ key: "import.done.failed", vars: { message: "disk full" }, tone: "warn" });
    expect(lines.map(keyOf)).toEqual(["import.done.failed", "import.done.trashed"]);
    expect(finalReport({ kind: "failed", error: "odd", trashed: [], left: [] }, read, p, null)[0]).toMatchObject({ vars: { message: "odd" } });
  });

  it("refused: the refusal, naming what's in the way", () => {
    expect(finalReport({ kind: "refused", code: "path-exists", paths: ["Writing/B/B.md"] }, read, p, null)).toEqual([
      { key: "import.refused.pathExists", vars: { path: "Writing/B/B.md" }, tone: "warn" },
    ]);
    expect(refusalLine("no-title", [])).toEqual({ key: "import.refused.noTitle", vars: { path: "" }, tone: "warn" });
  });

  it("every refusal has an English message", () => {
    for (const key of Object.values(REFUSAL_KEYS)) expect(en[key]).toBeTruthy();
  });
});
