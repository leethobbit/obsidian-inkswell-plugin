/**
 * Compile some chapters (#112): only the picked scenes come out, chapters keep
 * the numbers they have in the whole book, and an excerpt never lands on the
 * full manuscript's file.
 */
import { describe, expect, it } from "vitest";
import { runCompile } from "../src/compile/engine";
import { excerptBasename, excerptChapters, sameOutputName } from "../src/compile/excerpt";
import { readNumbering } from "../src/compile/chapter-numbers";
import { CompileConfig, DEFAULT_COMPILE_CONFIG } from "../src/compile/types";
import { Project } from "../src/projects/types";
import { releaseUnits } from "../src/serial/units";
import { inflateRawSync } from "node:zlib";
import { FakeApp } from "./fakes/fake-app";

const NUMBERED = { level: 1, number: "digits" };
const BY_CHAPTER: CompileConfig = {
  ...DEFAULT_COMPILE_CONFIG,
  sceneSteps: [
    { id: "strip-frontmatter", options: {} },
    { id: "group-by-chapter", options: NUMBERED },
  ],
};

interface S {
  title: string;
  chapter?: string;
  inactive?: boolean;
  missing?: boolean;
}

// Prologue · Anna (2 scenes) · an archived chapter · a missing one · a loose scene · Ben · Anna again
const BOOK: S[] = [
  { title: "P", chapter: "Prologue" },
  { title: "A1", chapter: "Anna" },
  { title: "A2", chapter: "Anna" },
  { title: "Gone", chapter: "Shelved", inactive: true },
  { title: "Lost", chapter: "Lost", missing: true },
  { title: "Loose" },
  { title: "B1", chapter: "Ben" },
  { title: "A3", chapter: "Anna" },
];
const pathOf = (s: S) => `Book/Scenes/${s.title}.md`;

function book(scenes: S[] = BOOK): { app: FakeApp; project: Project } {
  const notes: Record<string, string> = { "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n---\n" };
  for (const s of scenes) {
    if (!s.missing) notes[pathOf(s)] = `---\n${s.chapter ? `chapter: ${s.chapter}\n` : "status: draft\n"}---\ntext of ${s.title}\n`;
  }
  const app = new FakeApp(notes);
  const project: Project = {
    vaultPath: "Book/Book.md",
    draft: {
      format: "scenes",
      title: "Book",
      titleInFrontmatter: true,
      draftTitle: null,
      workflow: null,
      sceneFolder: "Scenes",
      scenes: scenes.map((s) => ({ title: s.title, indent: 0 })),
      ignoredFiles: [],
      sceneTemplate: null,
    },
    scenes: scenes.map((s) => ({
      title: s.title,
      indent: 0,
      path: s.missing ? null : pathOf(s),
      ...(s.inactive ? { inactive: true } : {}),
    })),
    unknownFiles: [],
    inkswell: null,
  };
  return { app, project };
}

const chaptersOf = (scenes: S[] = BOOK) =>
  excerptChapters(
    releaseUnits(scenes, undefined),
    (i) => (scenes[i].missing ? null : pathOf(scenes[i])),
    readNumbering(NUMBERED)
  );

const pick = (indices: number[], basename = "part") => ({
  excerpt: { paths: new Set(indices.flatMap((i) => chaptersOf()[i].paths)), basename },
});

const headingsIn = (text: string) => [...text.matchAll(/^# (.+)$/gm)].map((m) => m[1]);

describe("excerptChapters", () => {
  it("lists what the compile heads: numbered, archived and missing chapters left out, loose scenes by title", () => {
    expect(chaptersOf()).toEqual([
      { label: "Prologue", paths: ["Book/Scenes/P.md"] },
      { label: "Chapter 1: Anna", paths: ["Book/Scenes/A1.md", "Book/Scenes/A2.md"] },
      { label: "Loose", paths: ["Book/Scenes/Loose.md"] },
      { label: "Chapter 2: Ben", paths: ["Book/Scenes/B1.md"] },
      { label: "Chapter 3: Anna", paths: ["Book/Scenes/A3.md"] },
    ]);
  });

  it("agrees with the headings of a full compile", async () => {
    const { app, project } = book();
    const result = await runCompile(app.asApp(), project, BY_CHAPTER);
    expect(headingsIn(result.wordCountSource)).toEqual(
      chaptersOf().map((c) => c.label).filter((l) => l !== "Loose")
    );
  });
});

describe("runCompile with an excerpt", () => {
  it("writes only the picked chapters, numbered as in the whole book", async () => {
    const { app, project } = book();
    const result = await runCompile(app.asApp(), project, BY_CHAPTER, pick([3, 4]));
    expect(result.outputPath).toBe("Book/part.md");
    expect(headingsIn(result.wordCountSource)).toEqual(["Chapter 2: Ben", "Chapter 3: Anna"]);
    expect(result.wordCountSource).toBe("# Chapter 2: Ben\n\ntext of B1\n\n# Chapter 3: Anna\n\ntext of A3\n");
  });

  it("every single pick gives exactly that chapter's part of the full manuscript", async () => {
    const { app, project } = book();
    const full = (await runCompile(app.asApp(), project, BY_CHAPTER)).wordCountSource;
    for (let i = 0; i < chaptersOf().length; i++) {
      const part = (await runCompile(app.asApp(), project, BY_CHAPTER, pick([i], `part ${i}`))).wordCountSource;
      expect(full).toContain(part.trim());
      expect([...part.matchAll(/text of (\S+)/g)].map((m) => `Book/Scenes/${m[1]}.md`)).toEqual(chaptersOf()[i].paths);
    }
  });

  it("works when scenes aren't grouped, and with a heading per scene", async () => {
    const { app, project } = book();
    const plain = { ...DEFAULT_COMPILE_CONFIG };
    expect((await runCompile(app.asApp(), project, plain, pick([1]))).wordCountSource).toBe("text of A1\n\ntext of A2\n");
    const titled: CompileConfig = {
      ...plain,
      sceneSteps: [
        { id: "strip-frontmatter", options: {} },
        { id: "prepend-title", options: { level: 1 } },
      ],
    };
    expect(headingsIn((await runCompile(app.asApp(), project, titled, pick([1]))).wordCountSource)).toEqual(["A1", "A2"]);
  });

  it("leaves the full manuscript's file alone and refuses its name, whatever the case", async () => {
    const { app, project } = book();
    await runCompile(app.asApp(), project, BY_CHAPTER);
    const full = app.vault.raw("Book/manuscript.md");
    await runCompile(app.asApp(), project, BY_CHAPTER, pick([1]));
    for (const name of ["manuscript", "Manuscript", " manuscript ", "", "///"]) {
      const attempt = runCompile(app.asApp(), project, BY_CHAPTER, pick([1], name));
      if (name === "///") await attempt; // sanitizes to "---", a name of its own
      else await expect(attempt).rejects.toThrow("full manuscript");
    }
    expect(app.vault.raw("Book/manuscript.md")).toBe(full);
  });

  it("changes neither the scenes nor the book's compile settings", async () => {
    const { app, project } = book();
    const before = ["Book/Book.md", ...BOOK.filter((s) => !s.missing).map(pathOf)].map((p) => app.vault.raw(p));
    await runCompile(app.asApp(), project, BY_CHAPTER, pick([1, 3]));
    expect(["Book/Book.md", ...BOOK.filter((s) => !s.missing).map(pathOf)].map((p) => app.vault.raw(p))).toEqual(before);
  });

  it("says there's nothing to compile when the picked scenes are gone", async () => {
    const { app, project } = book();
    const excerpt = { paths: new Set(["Book/Scenes/Deleted.md"]), basename: "part" };
    await expect(runCompile(app.asApp(), project, BY_CHAPTER, { excerpt })).rejects.toThrow("No scenes with content");
  });

  it("counts lost paragraph breaks in the picked chapters only (#104)", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join("\n");
    const { app, project } = book();
    await app.vault.modify(app.file("Book/Scenes/A3.md") as never, `---\nchapter: Anna\n---\n${lines}\n`);
    const docx: CompileConfig = { ...BY_CHAPTER, format: "docx" };
    expect((await runCompile(app.asApp(), project, docx, pick([4], "last"))).runTogether).toBeGreaterThan(0);
    expect((await runCompile(app.asApp(), project, docx, pick([1], "first"))).runTogether).toBeUndefined();
  });
});

/** `word/document.xml` out of a .docx (local headers with sizes, as our writer makes them). */
function documentXml(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const cdName = buf.lastIndexOf("word/document.xml");
  const entry = cdName - 46;
  const size = buf.readUInt32LE(entry + 20);
  const at = buf.readUInt32LE(entry + 42);
  const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
  const data = buf.subarray(start, start + size);
  return (buf.readUInt16LE(entry + 10) === 8 ? inflateRawSync(data) : data).toString("utf8");
}

describe("built-in Word excerpt", () => {
  const DOCX: CompileConfig = { ...BY_CHAPTER, format: "docx" };
  const xmlOf = async (opts: Parameters<typeof runCompile>[3]) => {
    const { app, project } = book();
    const { outputPath } = await runCompile(app.asApp(), project, DOCX, opts);
    return documentXml(app.vault.binary(outputPath) as Uint8Array);
  };

  it("has no END line, unless every chapter was picked", async () => {
    expect(await xmlOf({})).toContain(">END<");
    expect(await xmlOf(pick([4]))).not.toContain(">END<");
    expect(await xmlOf(pick([0, 1, 2, 3, 4]))).toContain(">END<");
  });
});

describe("excerptBasename", () => {
  const labels = ["Prologue", "Chapter 1: Anna", "Chapter 2: Ben", "Interlude", "Chapter 3: Cy"];
  const name = (picked: number[], from: string[] = labels) => excerptBasename("manuscript", from, new Set(picked));

  it("names one chapter, a run, and separate picks", () => {
    expect(name([1])).toBe("manuscript - Chapter 1 - Anna");
    expect(name([2, 1])).toBe("manuscript - Chapter 1 - Anna to Chapter 2 - Ben");
    expect(name([0, 2, 3])).toBe("manuscript - Prologue, Chapter 2 - Ben to Interlude");
  });

  it("tells apart two chapters with the same name (POV-named chapters)", () => {
    expect(name([0], ["Anna", "Ben", "anna"])).toBe("manuscript - Anna");
    expect(name([2], ["Anna", "Ben", "anna"])).toBe("manuscript - anna (2)");
  });

  it("stays short enough for a file name", () => {
    const long = Array.from({ length: 40 }, (_, i) => `${i} ${"very long chapter name ".repeat(6)}`);
    expect(name([5], long).length).toBeLessThan(70);
    expect(name(long.map((_, i) => i).filter((i) => i % 2 === 0), long)).toMatch(/ and 19 more$/);
  });

  it("is never the full manuscript's name once something is picked", () => {
    for (let i = 0; i < labels.length; i++) expect(sameOutputName(name([i]), "manuscript")).toBe(false);
    expect(sameOutputName("Manuscript ", "manuscript")).toBe(true);
  });
});
