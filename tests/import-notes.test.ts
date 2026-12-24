/**
 * Importer, stage 3: the text of `Import notes.md` (plan §7 D7). An English
 * header (source, date, rules, counts), then every SKIPPED front/back-matter
 * segment verbatim, then what hung on headings that became titles. Every
 * fixture also runs the never-drops-prose invariant over scenes + notes.
 */
import { describe, expect, it } from "vitest";
import { importNotesParts, joinImportNotes, renderImportNotes, type SceneRenderOptions } from "../src/import/to-markdown";
import type { ImportPlan, ImportRun, ReadResult } from "../src/import/types";
import { findGaps } from "../src/lib/placeholders";
import { expectNoProseDropped } from "./helpers/import-invariant";
import { RULES, chapter, docxRead, image, mdRead, para, planOf, scene, segment, t } from "./helpers/import-read";

const INFO = { sourceName: "My Novel.docx", at: "2026-12-23T10:05" };
const OPTS: Partial<SceneRenderOptions> = { imageLink: (key) => `Images/${key}` };

/** Import notes for `read` + `plan`, after checking the invariant over both. */
function notesFor(read: ReadResult, plan: ImportPlan, opts: Partial<SceneRenderOptions> = OPTS): string {
  expectNoProseDropped(read, plan, opts);
  return renderImportNotes(read, plan, INFO, opts);
}

/** The note without its header: the sections, as written. */
function body(read: ReadResult, plan: ImportPlan, opts: Partial<SceneRenderOptions> = OPTS): string {
  const all = notesFor(read, plan, opts);
  const at = all.indexOf("\n\n## ", all.indexOf("## Counts"));
  return at < 0 ? "" : all.slice(at + 2);
}

describe("header", () => {
  it("names the source and date, the rules, and every count", () => {
    const read = docxRead([para("Chapter One", { level: 1 }), para("It began."), para("© 2026 Anna Roe")], {
      omissions: {
        deletedWords: 1234,
        acceptedInsertions: 5,
        headerFooterWords: 0,
        hiddenWords: 7,
        unsupportedImages: ["chart.emf", "diagram.wmf"],
      },
    });
    const plan = planOf([chapter("Chapter One", 0, [{ ...scene([1]), words: 12345 }])], {
      droppedEmptyScenes: 2,
      segments: [segment([2], { kind: "copyright", title: "Copyright", words: 4 })],
    });
    const header = notesFor(read, plan).split("\n\n## Skipped")[0];
    expect(header).toBe(
      [
        "# Import notes",
        "Imported from My Novel.docx on 2026-12-23 10:05. This note keeps what didn't become a scene: skipped front and back matter, and the footnotes, comments and images of headings that became titles. Deleting it changes nothing in the book.",
        "## How it was split",
        [
          "- Chapters: Heading 1",
          "- Parts: none",
          "- Scenes: split at scene breaks",
          "- Blank-line gaps: kept as prose",
          "- Comments: NOTE markers in the text",
        ].join("\n"),
        "## Counts",
        [
          "- Chapters: 1",
          "- Scenes: 1",
          "- Words in scenes: 12,345",
          "- Skipped sections: 1 (4 words)",
          "- Empty scenes dropped: 2",
          "- Deleted tracked-change words (dropped): 1,234",
          "- Tracked insertions (accepted): 5",
          "- Header and footer words (not imported): 0",
          "- Hidden words (not imported): 7",
          "- Comments left out: 0",
          "- Images not supported: 2 (chart.emf, diagram.wmf)",
        ].join("\n"),
      ].join("\n\n"),
    );
  });

  it("describes the other rules in words", () => {
    const read = docxRead([para("Text.")]);
    const plan = planOf([chapter("Chapter", 0, [scene([0])])], {
      rules: { chapters: { by: "lines" }, acts: { by: "heading", level: 1 }, splitScenes: false, blankLineBreaks: true, comments: "omit" },
    });
    const out = notesFor(read, plan);
    expect(out).toContain('- Chapters: "Chapter" lines\n- Parts: Heading 1\n- Scenes: one note per chapter');
    expect(out).toContain("- Blank-line gaps: scene breaks\n- Comments: left out");
    expect(out).toContain("- Images not supported: 0");
    const pages = planOf([chapter("C", 0, [scene([0])])], { rules: { ...RULES, chapters: { by: "pageBreaks" } } });
    expect(notesFor(read, pages)).toContain("- Chapters: page breaks");
    const none = planOf([chapter("C", 0, [scene([0])])], { rules: { ...RULES, chapters: { by: "none" } } });
    expect(notesFor(read, none)).toContain("- Chapters: not split");
  });

  it("escapes a source name that would read as Markdown", () => {
    const read = docxRead([para("Text.")]);
    const out = renderImportNotes(read, planOf([chapter("C", 0, [scene([0])])]), { ...INFO, sourceName: "*draft* #2 [[v3]].md" }, OPTS);
    expect(out).toContain("Imported from \\*draft\\* #2 [\\[v3]].md on");
  });

  it("ends with a newline, the note's only one at the end", () => {
    const read = docxRead([para("Text.")]);
    const out = notesFor(read, planOf([chapter("C", 0, [scene([0])])]));
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
  });
});

describe("skipped front and back matter", () => {
  // 0-1 copyright (skipped), 2-3 dedication (kept: a scene), 4-5 chapter, 6-7 about (skipped)
  const read = docxRead([
    para("Copyright © 2026 Anna Roe"),
    para([t("All rights "), t("reserved", "italic"), t(".")]),
    para("Dedication"),
    para("For Ben."),
    para("Chapter One", { level: 1 }),
    para("It began."),
    para("About the author"),
    para("Anna lives by the sea."),
  ]);
  const plan = planOf([chapter("Chapter One", 4, [scene([5])])], {
    opening: [scene([3], "Dedication", 2)],
    segments: [
      segment([0, 1], { kind: "copyright", title: "" }),
      segment([3], { kind: "other", title: "Dedication", action: "keep", start: 2 }),
      segment([7], { kind: "back-matter", title: "About the author", position: "back", start: 6 }),
    ],
  });

  it("writes each skipped segment under its own heading, in order; kept ones aren't repeated", () => {
    expect(body(read, plan)).toBe(
      "## Skipped: Copyright\n\nCopyright © 2026 Anna Roe\n\nAll rights *reserved*.\n\n## Skipped: About the author\n\nAnna lives by the sea.\n",
    );
  });

  it("gives the parts as sections", () => {
    const parts = importNotesParts(read, plan, INFO, OPTS);
    expect(parts.header.startsWith("# Import notes\n\n")).toBe(true);
    expect(parts.sections).toEqual([
      { level: 2, kind: "skipped", heading: "Skipped: Copyright", markdown: "Copyright © 2026 Anna Roe\n\nAll rights *reserved*." },
      { level: 2, kind: "skipped", heading: "Skipped: About the author", markdown: "Anna lives by the sea." },
    ]);
  });

  it("names an untitled segment by its kind", () => {
    const r = docxRead([para("1. Chapter One"), para("Chapter One", { level: 1 }), para("Text.")]);
    const p = planOf([chapter("Chapter One", 1, [scene([2])])], { segments: [segment([0], { kind: "contents", title: " " })] });
    expect(body(r, p)).toBe("## Skipped: Contents\n\n1\\. Chapter One\n");
  });

  it("keeps a Markdown source's skipped text byte for byte", () => {
    const source = "Copyright 2026 *Anna*  \nAll rights reserved.\n\n# Chapter 1\n\nText.\n";
    const r = mdRead(source);
    const p = planOf([chapter("Chapter 1", 1, [scene([2])])], { segments: [segment([0], { kind: "copyright", title: "Copyright" })] });
    expect(body(r, p)).toBe("## Skipped: Copyright\n\nCopyright 2026 *Anna*  \nAll rights reserved.\n");
  });
});

describe("footnotes, comments and images that hung on a title", () => {
  const notes = new Map<string, ImportRun[][]>([
    ["fn1", [[t("Source: the archive.")]]],
    ["fn2", [[t("A note on the chapter title.")]]],
    ["fn3", [[t("With thanks.")]]],
  ]);

  it("numbers footnotes once across the whole note, defining each after its section", () => {
    const read = docxRead(
      [
        para([t("Epigraph."), { note: "fn1" }]),
        para([t("Chapter One"), { note: "fn2" }], { level: 1 }),
        para("Body."),
        para([t("Afterword."), { note: "fn3" }, t(" Again"), { note: "fn1" }]),
      ],
      { notes },
    );
    const plan = planOf([chapter("Chapter One", 1, [scene([2])])], {
      segments: [
        segment([0], { kind: "other", title: "Epigraph" }),
        segment([3], { kind: "back-matter", title: "Afterword", position: "back" }),
      ],
    });
    expect(body(read, plan)).toBe(
      [
        "## Skipped: Epigraph",
        "Epigraph.[^1]",
        "[^1]: Source: the archive.",
        "## Skipped: Afterword",
        "Afterword.[^2] Again[^1]",
        "[^2]: With thanks.",
        "## On headings",
        "### Chapter One[^3]",
        "[^3]: A note on the chapter title.",
      ].join("\n\n") + "\n",
    );
  });

  const comments = new Map([
    ["c1", { author: "Ed", text: "Rename?" }],
    ["c2", { text: "Cut this?" }],
    ["c3", { text: "Fix the year" }],
  ]);
  const read = docxRead(
    [
      para([t("© 2026"), { comment: "c3" }]),
      para([t("Chapter One"), { comment: "c1" }], { level: 1 }),
      para([t("Body"), { comment: "c2" }, t(" text.")]),
    ],
    { comments },
  );
  const plan = (mode: "notes" | "omit") =>
    planOf([chapter("Chapter One", 1, [scene([2])])], {
      rules: { ...RULES, comments: mode },
      segments: [segment([0], { kind: "copyright", title: "Copyright" })],
    });

  it("keeps a heading's comment as a NOTE marker Revise → Todos lists", () => {
    const out = body(read, plan("notes"));
    expect(out).toBe(
      "## Skipped: Copyright\n\n© 2026[NOTE: Fix the year]\n\n## On headings\n\n### Chapter One\n\n[NOTE: Rename? — Ed]\n",
    );
    expect(findGaps(out).map((g) => g.token)).toEqual(["[NOTE: Fix the year]", "[NOTE: Rename? — Ed]"]);
  });

  it("counts every comment left out (scenes, headings, skipped text) when comments are omitted", () => {
    const out = notesFor(read, plan("omit"));
    expect(out).toContain("- Comments left out: 3\n");
    expect(out).not.toContain("NOTE");
    expect(out).not.toContain("On headings");
    expect(out.endsWith("## Skipped: Copyright\n\n© 2026\n")).toBe(true);
  });

  it("embeds a heading's image, and labels entries without text", () => {
    const r = docxRead(
      [
        para([t("Part One"), { image: "media/map.png" }], { level: 1 }),
        para([{ comment: "c2" }], { empty: true }),
        para("Text."),
        para([t("* * *"), { comment: "c1" }]),
        para("More."),
      ],
      { comments, images: new Map([["media/map.png", image("map.png")]]) },
    );
    const p = planOf([chapter("Part One", 0, [scene([2]), scene([4], "Scene", 4)])]);
    expect(body(r, p)).toBe(
      [
        "## On headings",
        "### Part One",
        "![[Images/media/map.png]]",
        "### Paragraph 2",
        "[NOTE: Cut this?]",
        "### Scene break (paragraph 4)",
        "[NOTE: Rename? — Ed]",
      ].join("\n\n") + "\n",
    );
  });

  it("leaves out a heading whose objects write nothing", () => {
    const r = docxRead([para([t("Chapter One"), { image: "media/gone.emf" }, { note: "missing" }], { level: 1 }), para("Text.")]);
    expect(body(r, planOf([chapter("Chapter One", 0, [scene([1])])]))).toBe("");
  });
});

describe("text no scene holds", () => {
  it("lands in its own section rather than being lost", () => {
    const read = docxRead([para("Chapter One", { level: 1 }), para("Stray line the splitter left out."), para("Text.")]);
    const plan = planOf([chapter("Chapter One", 0, [scene([2])])]);
    expect(body(read, plan)).toBe("## Not placed in a scene\n\nStray line the splitter left out.\n");
  });

  it("tags each section with what it holds (the dialog's final report reads the kinds)", () => {
    const read = docxRead([
      para("© 2026 Anna Roe"),
      para([t("Chapter One"), { comment: "c1" }], { level: 1 }),
      para("Stray line the splitter left out."),
      para("Text."),
    ], { comments: new Map([["c1", { text: "Rename?" }]]) });
    const plan = planOf([chapter("Chapter One", 1, [scene([3])])], {
      segments: [segment([0], { kind: "copyright", title: "Copyright" })],
    });
    const parts = importNotesParts(read, plan, INFO, OPTS);
    expect(parts.sections.map((s) => [s.kind, s.level])).toEqual([
      ["skipped", 2],
      ["on-headings", 2],
      ["on-heading", 3],
      ["unplaced", 2],
    ]);
    // The joined text is renderImportNotes' own.
    expect(joinImportNotes(parts)).toBe(renderImportNotes(read, plan, INFO, OPTS));
  });

  it("matches a title however its footnote spaced it", () => {
    const notes = new Map<string, ImportRun[][]>([["fn1", [[t("Note.")]]]]);
    const read = docxRead([para([t("Chap"), { note: "fn1" }, t("ter One")], { level: 1 }), para("Text.")], { notes });
    const plan = planOf([chapter("Chapter One", 0, [scene([1])])]);
    expect(body(read, plan)).toBe("## On headings\n\n### Chap ter One[^1]\n\n[^1]: Note.\n");
  });
});
