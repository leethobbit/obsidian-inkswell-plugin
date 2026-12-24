/**
 * plan-paths (pure): titles → file names (§6.7), case-insensitive uniqueness,
 * the folder rule (D2), and the full path list in creation order (D4/D5).
 */
import { describe, expect, it } from "vitest";
import {
  IMPORT_NOTES_NAME,
  MAX_NAME_LENGTH,
  NameClaims,
  chooseBookFolder,
  cleanSceneFolder,
  fileNameFor,
  firstClash,
  planImportPaths,
  scenesInOrder,
} from "../src/import/plan-paths";
import { readMarkdown } from "../src/import/md-read";
import { detectRules, splitPlan } from "../src/import/split";
import { buildPlan, sampleSpec } from "./fakes/import-plan";

describe("fileNameFor", () => {
  it("turns a colon into ' - ', brackets into parens, and drops # ^ |", () => {
    expect(fileNameFor("Chapter 1: Salt")).toBe("Chapter 1 - Salt");
    expect(fileNameFor("Chapter 1:Salt  :  Sea")).toBe("Chapter 1 - Salt - Sea");
    expect(fileNameFor("The [Lost] Year")).toBe("The (Lost) Year");
    expect(fileNameFor("Book #1 ^a | b")).toBe("Book 1 a b");
  });

  it("strips characters file systems refuse, and edge dots and spaces", () => {
    expect(fileNameFor('What? "Why" <now> a/b\\c *d*')).toBe("What- -Why- -now- a-b-c -d-");
    expect(fileNameFor("  ...Dots...  ")).toBe("Dots");
    expect(fileNameFor("Tab\there\nnewline")).toBe("Tab here newline");
  });

  it("normalizes to NFC (a decomposed é becomes one character)", () => {
    const decomposed = "Cafe\u0301";
    expect(fileNameFor(decomposed)).toBe("Caf\u00e9");
    expect(fileNameFor(decomposed).length).toBe(4);
  });

  it("caps at 100 characters without splitting a surrogate pair", () => {
    const long = "a".repeat(150);
    expect(fileNameFor(long)).toHaveLength(MAX_NAME_LENGTH);
    // U+20000, a CJK letter outside the BMP (two UTF-16 units each).
    const astral = "\u{20000}".repeat(120);
    const name = fileNameFor(astral);
    expect(Array.from(name)).toHaveLength(MAX_NAME_LENGTH);
    expect(name).toBe("\u{20000}".repeat(MAX_NAME_LENGTH));
    // A cut that lands on a space or dot is trimmed.
    expect(fileNameFor(`${"b".repeat(99)} tail`)).toBe("b".repeat(99));
  });

  it("keeps Windows device names usable", () => {
    expect(fileNameFor("Con")).toBe("Con_");
    expect(fileNameFor("aux. The heist")).toBe("aux_. The heist");
    expect(fileNameFor("Conquest")).toBe("Conquest");
  });

  it("returns '' when no letter or digit is left (callers number it)", () => {
    expect(fileNameFor("###")).toBe("");
    expect(fileNameFor("  ")).toBe("");
    expect(fileNameFor("* * *")).toBe("");
    expect(fileNameFor("❦")).toBe("");
    expect(fileNameFor("1984")).toBe("1984");
  });
});

describe("NameClaims", () => {
  it("suffixes clashes ' 2', ' 3', compared case-insensitively", () => {
    const names = new NameClaims();
    expect(names.claim("Prologue", ".md")).toBe("Prologue");
    expect(names.claim("PROLOGUE", ".md")).toBe("PROLOGUE 2");
    expect(names.claim("prologue", ".md")).toBe("prologue 3");
  });

  it("compares with the extension, and honours names claimed up front", () => {
    const names = new NameClaims(["Book.md"]);
    expect(names.claim("book", ".md")).toBe("book 2");
    expect(names.claim("book", ".png")).toBe("book");
  });
});

describe("chooseBookFolder / cleanSceneFolder", () => {
  it("takes <base>/<name>, else <name> 2, <name> 3", () => {
    const taken = new Set(["Writing/Glass", "Writing/Glass 2"]);
    expect(chooseBookFolder("Writing", "Glass", (p) => taken.has(p))).toBe("Writing/Glass 3");
    expect(chooseBookFolder("", "Glass", () => false)).toBe("Glass");
  });

  it("never lets a scene folder climb out of the book folder", () => {
    expect(cleanSceneFolder("Draft 1")).toBe("Draft 1");
    expect(cleanSceneFolder("/")).toBe("/");
    expect(cleanSceneFolder("")).toBe("/");
    expect(cleanSceneFolder("../../Elsewhere")).toBe("Elsewhere");
    expect(cleanSceneFolder("a/../b/")).toBe("a/b");
  });
});

describe("planImportPaths", () => {
  it("lists scenes in manuscript order, then images, Import notes, and the index LAST", () => {
    const { plan } = buildPlan(sampleSpec());
    const p = planImportPaths({
      plan,
      title: "The Glass Harbor",
      folder: "Writing/The Glass Harbor",
      sceneFolder: "Draft 1",
      images: [{ key: "rId5", name: "image1.png" }],
    });
    expect(p.index).toBe("Writing/The Glass Harbor/The Glass Harbor.md");
    expect(p.importNotes).toBe("Writing/The Glass Harbor/Import notes.md");
    expect(p.scenes.map((s) => s.title)).toEqual([
      "Opening",
      "Chapter 1 - Salt – 1",
      "Chapter 1 - Salt – 2",
      "Anna",
      "Anna 2",
    ]);
    expect(p.files).toEqual([
      ...p.scenes.map((s) => `Writing/The Glass Harbor/Draft 1/${s.title}.md`),
      "Writing/The Glass Harbor/Images/image1.png",
      "Writing/The Glass Harbor/Import notes.md",
      "Writing/The Glass Harbor/The Glass Harbor.md",
    ]);
    expect(p.folders).toEqual([
      "Writing/The Glass Harbor",
      "Writing/The Glass Harbor/Draft 1",
      "Writing/The Glass Harbor/Images",
    ]);
  });

  it("anchors every chapter on its first scene, keeps titles verbatim, and maps acts", () => {
    const { plan } = buildPlan(sampleSpec());
    const p = planImportPaths({ plan, title: "Glass", folder: "Glass", sceneFolder: "Draft 1" });
    expect(p.acts).toEqual(["Part One", "Part Two"]);
    expect(p.chapters).toEqual([
      { title: "Chapter 1: Salt", act: 0, firstScene: "Chapter 1 - Salt – 1" },
      { title: "Anna", act: 1, firstScene: "Anna" },
      { title: "Anna", act: 1, firstScene: "Anna 2" },
    ]);
    expect(p.scenes.map((s) => s.chapter)).toEqual([undefined, 0, 0, 1, 2]);
  });

  it("with the scene folder = the book folder, a scene yields the index's and Import notes' names", () => {
    const { plan } = buildPlan({
      chapters: [
        { title: "Glass", scenes: [{ title: "glass", text: "One." }] },
        { title: "Notes", scenes: [{ title: IMPORT_NOTES_NAME, text: "Two." }] },
      ],
    });
    const p = planImportPaths({ plan, title: "Glass", folder: "Glass", sceneFolder: "/" });
    expect(p.sceneFolder).toBe("Glass");
    expect(p.sceneFolderSetting).toBe("/");
    expect(p.scenes.map((s) => s.title)).toEqual(["glass 2", "Import notes 2"]);
    expect(p.folders).toEqual(["Glass"]);
    expect(firstClash(p.files)).toBeNull();
  });

  it("falls back to numbered names when a title leaves nothing", () => {
    const { plan } = buildPlan({ chapters: [{ title: "§", scenes: [{ title: "***", text: "Prose." }] }] });
    const p = planImportPaths({ plan, title: "Book", folder: "Book", sceneFolder: "Scenes" });
    expect(p.scenes[0].title).toBe("Scene 1");
    // A chapter title isn't a file name: it's kept as written.
    expect(p.chapters[0].title).toBe("§");
  });

  it("writes an untitled chapter (rule none: \"Don't split\") as chapterless scenes", () => {
    const { plan } = buildPlan({
      chapters: [{ title: "", scenes: [{ title: "Book – 1", text: "One." }, { title: "Book – 2", text: "Two." }] }],
    });
    const p = planImportPaths({ plan, title: "Book", folder: "Book", sceneFolder: "Scenes" });
    expect(p.chapters).toEqual([]);
    expect(p.scenes.map((s) => s.chapter)).toEqual([undefined, undefined]);
    expect(scenesInOrder(plan).map((s) => s.chapter)).toEqual([undefined, undefined]);
  });

  it("gives the real splitter's \"Don't split\" plan no chapter run", () => {
    const read = readMarkdown("One long opening.\n\n***\n\nAnd then more.\n");
    const plan = splitPlan(read, { ...detectRules(read, "novel"), chapters: { by: "none" } });
    expect(plan.chapters).toHaveLength(1);
    expect(plan.chapters[0].title).toBe("");
    const p = planImportPaths({ plan, title: "Short", folder: "Short", sceneFolder: "/" });
    expect(p.chapters).toEqual([]);
    expect(p.scenes).toHaveLength(2);
    expect(p.scenes.every((s) => s.chapter === undefined)).toBe(true);
  });

  it("dedupes image names case-insensitively and keeps their extension", () => {
    const { plan } = buildPlan({ chapters: [{ title: "C", scenes: [{ title: "S", text: "x" }] }] });
    const p = planImportPaths({
      plan,
      title: "Book",
      folder: "Book",
      sceneFolder: "Scenes",
      images: [
        { key: "a", name: "image1.PNG" },
        { key: "b", name: "Image1.png" },
        { key: "c", name: "###.jpg" },
      ],
    });
    expect(p.images.map((i) => i.path)).toEqual([
      "Book/Images/image1.png",
      "Book/Images/Image1 2.png",
      "Book/Images/image-3.jpg",
    ]);
  });

  it("refuses a title that leaves no file name", () => {
    const { plan } = buildPlan({ chapters: [] });
    expect(() => planImportPaths({ plan, title: "##", folder: "x", sceneFolder: "/" })).toThrow();
  });
});

describe("scenesInOrder", () => {
  it("writes kept back matter once, as the chapter the splitter made of it (real reader + splitter)", () => {
    const prose = (s: string) => `${s} ${"and the boats were painted and ready again for the long summer ".repeat(2)}`;
    const read = readMarkdown(
      `# Chapter 1\n\n${prose("She left.")}\n\n# Chapter 2\n\n${prose("She came back.")}\n\n# Acknowledgments\n\nThanks to everyone.\n`
    );
    const rules = detectRules(read, "novel");
    const back = splitPlan(read, rules).segments.find((g) => g.position === "back");
    expect(back?.title).toBe("Acknowledgments");
    const plan = splitPlan(read, rules, { segment: { [back!.start]: "keep" } });
    const order = scenesInOrder(plan);
    expect(order.map((s) => [s.scene.title, s.chapter])).toEqual([
      ["Chapter 1", 0],
      ["Chapter 2", 1],
      ["Acknowledgments", 2],
    ]);
    // No paragraph is written into two scenes.
    const written = order.flatMap((s) => s.scene.body);
    expect(new Set(written).size).toBe(written.length);
  });

  it("writes a kept front-matter segment once, as the opening scene the splitter made of it", () => {
    const read = readMarkdown(
      `## Dedication\n\nFor Anna, who waited.\n\n# Chapter 1\n\n${"She left the harbor before dawn and did not look back. ".repeat(3)}\n`
    );
    const rules = detectRules(read, "novel");
    const front = splitPlan(read, rules).segments.find((g) => g.position === "front");
    expect(front).toBeDefined();
    const plan = splitPlan(read, rules, { segment: { [front!.start]: "keep" } });
    expect(plan.opening).toHaveLength(1);
    const order = scenesInOrder(plan);
    expect(order.filter((s) => s.chapter === undefined)).toHaveLength(1);
    const written = order.flatMap((s) => s.scene.body);
    expect(new Set(written).size).toBe(written.length);
  });

  it("doesn't repeat a kept segment that is already an opening scene", () => {
    const built = buildPlan({
      opening: [{ title: "Opening", text: "Dedication." }],
      chapters: [{ title: "One", scenes: [{ title: "One", text: "Body." }] }],
    });
    const opening = built.plan.opening[0];
    built.plan.segments.push({
      start: opening.start,
      body: opening.body,
      kind: "other",
      title: "Opening",
      action: "keep",
      position: "front",
      words: 1,
    });
    expect(scenesInOrder(built.plan).map((s) => s.scene.title)).toEqual(["Opening", "One"]);
  });
});

describe("firstClash", () => {
  it("finds two paths that differ only by case", () => {
    expect(firstClash(["a/B.md", "a/c.md", "A/b.md"])).toBe("A/b.md");
    expect(firstClash(["a/b.md", "a/b.png"])).toBeNull();
  });
});
