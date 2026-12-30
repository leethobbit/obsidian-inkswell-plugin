/**
 * runCompile end-to-end over the in-memory vault: scene loading (order, missing
 * paths, chapter meta), output written through the vault API (registered file,
 * overwrite-in-place), and the error paths. The pure assembly stages are covered
 * separately in compile-assemble.test.ts.
 */
import { describe, expect, it } from "vitest";
import { OutputExistsError, runCompile } from "../src/compile/engine";
import { isOwnCompile } from "../src/compile/docx";
import { CompileConfig, DEFAULT_COMPILE_CONFIG } from "../src/compile/types";
import { Project } from "../src/projects/types";
import { TFile } from "./fakes/obsidian";
import { FakeApp } from "./fakes/fake-app";
import { unzip } from "./fakes/unzip";

/** Output with its fingerprint stamp put back to the bare marker (the stamp itself is tested below). */
const unstamp = (text: string | undefined): string =>
  (text ?? "").replace(/<!-- inkswell:compile fp=\S+ -->/, "<!-- inkswell:compile -->");

const CONFIG: CompileConfig = { ...DEFAULT_COMPILE_CONFIG }; // md, strip-frontmatter etc.

function seededApp(): FakeApp {
  return new FakeApp({
    "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n    - Two\n---\n",
    "Book/Scenes/One.md": "---\nstatus: draft\nchapter: Part I\n---\nScene one prose.\n",
    "Book/Scenes/Two.md": "Scene two prose, no frontmatter.\n",
  });
}

function project(app: FakeApp, scenes: Array<{ title: string; path: string | null }>): Project {
  return {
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
    scenes: scenes.map((s) => ({ title: s.title, indent: 0, path: s.path })),
    unknownFiles: [],
    inkswell: null,
  };
}

describe("runCompile (md)", () => {
  it("assembles scenes in order, strips their frontmatter, and writes a registered vault file", async () => {
    const app = seededApp();
    const p = project(app, [
      { title: "One", path: "Book/Scenes/One.md" },
      { title: "Two", path: "Book/Scenes/Two.md" },
    ]);

    const result = await runCompile(app.asApp(), p, CONFIG);

    expect(result.outputPath).toBe("Book/manuscript.md");
    // Written through the vault API: the file is REGISTERED, not just bytes on disk.
    const out = app.vault.getAbstractFileByPath("Book/manuscript.md");
    expect(out).toBeInstanceOf(TFile);
    const content = unstamp(app.vault.raw("Book/manuscript.md") ?? "");
    // First line: the ownership marker that lets the next compile recognize its
    // own output; trim-blank-lines then collapses the join to one blank line.
    expect(content).toBe(
      "<!-- inkswell:compile -->\nScene one prose.\n\nScene two prose, no frontmatter.\n"
    );
    expect(content).not.toContain("status: draft"); // strip-frontmatter ran
    // The marker never inflates the word count (it's not in wordCountSource).
    expect(result.wordCountSource).not.toContain("inkswell:compile");
  });

  it("flattens links in the output (default config) without touching the source scene", async () => {
    const app = new FakeApp({
      "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n---\n",
      "Book/Scenes/One.md":
        "She'd tell her [[Beatrice|sister]] about [[The Lattice#Origins]].\n" +
        "![[Other Scene]]\n![[map.png]]\nA [markdown link](https://example.com) too.\n",
    });
    const before = app.vault.raw("Book/Scenes/One.md");
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);

    const result = await runCompile(app.asApp(), p, CONFIG);

    expect(result.wordCountSource).toBe(
      "She'd tell her sister about The Lattice.\n\n![](map.png)\nA markdown link too.\n"
    );
    expect(app.vault.raw("Book/Scenes/One.md")).toBe(before);
  });

  it("overwrites the previous compile in place (same file identity, no duplicate)", async () => {
    const app = seededApp();
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);

    await runCompile(app.asApp(), p, CONFIG);
    const first = app.vault.getAbstractFileByPath("Book/manuscript.md");

    await app.vault.modify(app.file("Book/Scenes/One.md") as never, "Rewritten prose.\n");
    await runCompile(app.asApp(), p, CONFIG);

    const second = app.vault.getAbstractFileByPath("Book/manuscript.md");
    expect(second).toBe(first); // modified, not recreated — the marker vouched for it
    expect(unstamp(app.vault.raw("Book/manuscript.md"))).toBe(
      "<!-- inkswell:compile -->\nRewritten prose.\n"
    );
  });

  it("skips scenes whose file is missing instead of failing the whole compile", async () => {
    const app = seededApp();
    const p = project(app, [
      { title: "One", path: "Book/Scenes/One.md" },
      { title: "Ghost", path: null },
      { title: "Gone", path: "Book/Scenes/Gone.md" }, // listed but no file
    ]);

    const result = await runCompile(app.asApp(), p, CONFIG);
    expect(unstamp(app.vault.raw(result.outputPath))).toBe(
      "<!-- inkswell:compile -->\nScene one prose.\n"
    );
  });

  it("compiles a single-scene draft from the index note itself", async () => {
    const app = new FakeApp({
      "Solo.md": "---\nlongform:\n  format: single\n  title: Solo\n---\nThe whole story.\n",
    });
    const p: Project = {
      vaultPath: "Solo.md",
      draft: {
        format: "single",
        title: "Solo",
        titleInFrontmatter: true,
        draftTitle: null,
        workflow: null,
      },
      scenes: [],
      unknownFiles: [],
      inkswell: null,
    };

    const result = await runCompile(app.asApp(), p, CONFIG);
    expect(result.outputPath).toBe("manuscript.md"); // index at vault root
    expect(unstamp(app.vault.raw("manuscript.md"))).toBe(
      "<!-- inkswell:compile -->\nThe whole story.\n"
    );
  });

  it("throws the no-scenes error when nothing resolves to content", async () => {
    const app = seededApp();
    const p = project(app, [{ title: "Ghost", path: null }]);
    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(
      "No scenes with content to compile."
    );
  });

  it("refuses to write over a folder at the output path", async () => {
    const app = seededApp();
    await app.vault.createFolder("Book/manuscript.md");
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);
    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(
      /folder with that name exists/
    );
  });

  it("refuses to overwrite a marker-less note at the output path (H1 guard)", async () => {
    const app = seededApp();
    app.vault.seed("Book/manuscript.md", "A hand-written note that shares the name.\n");
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);

    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(OutputExistsError);
    // The note was NOT touched.
    expect(app.vault.raw("Book/manuscript.md")).toBe(
      "A hand-written note that shares the name.\n"
    );

    // The confirmed path replaces it (the panel backs it up first).
    await runCompile(app.asApp(), p, CONFIG, { allowOverwrite: true });
    expect(app.vault.raw("Book/manuscript.md")).toContain("Scene one prose.");
  });

  it("an output the writer EDITED is not replaced without asking (#11); an untouched one is", async () => {
    const app = seededApp();
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);
    await runCompile(app.asApp(), p, CONFIG);
    const out = app.file("Book/manuscript.md") as never;

    // Untouched (line endings aside) → replaced silently.
    await app.vault.modify(out, (app.vault.raw("Book/manuscript.md") ?? "").replace(/\n/g, "\r\n"));
    await runCompile(app.asApp(), p, CONFIG);

    // A polish pass in the compiled file → refused; the edit survives.
    const edited = (app.vault.raw("Book/manuscript.md") ?? "") + "A line I fixed by hand.\n";
    await app.vault.modify(out, edited);
    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(OutputExistsError);
    expect(app.vault.raw("Book/manuscript.md")).toBe(edited);

    // The bare marker of 1.33.2 and before survives edits, so it proves nothing.
    await app.vault.modify(out, "<!-- inkswell:compile -->\nOld output, maybe edited.\n");
    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(OutputExistsError);
  });

  it("sanitizes a path-escaping output name instead of resolving a sibling path", async () => {
    const app = seededApp();
    const p = project(app, [{ title: "One", path: "Book/Scenes/One.md" }]);
    const cfg: CompileConfig = { ...CONFIG, targetBasename: "Scenes/One" };

    const result = await runCompile(app.asApp(), p, cfg);
    // The "/" is neutralized by the same sanitizer every filename input uses —
    // the output lands in the project folder, and the SCENE FILE is untouched.
    expect(result.outputPath).toBe("Book/Scenes-One.md");
    expect(app.vault.raw("Book/Scenes/One.md")).toContain("Scene one prose.");
  });

  it("never modifies the scene files it reads", async () => {
    const app = seededApp();
    const before = {
      one: app.vault.raw("Book/Scenes/One.md"),
      two: app.vault.raw("Book/Scenes/Two.md"),
      index: app.vault.raw("Book/Book.md"),
    };
    const p = project(app, [
      { title: "One", path: "Book/Scenes/One.md" },
      { title: "Two", path: "Book/Scenes/Two.md" },
    ]);
    await runCompile(app.asApp(), p, CONFIG);
    expect(app.vault.raw("Book/Scenes/One.md")).toBe(before.one);
    expect(app.vault.raw("Book/Scenes/Two.md")).toBe(before.two);
    expect(app.vault.raw("Book/Book.md")).toBe(before.index);
  });
});

describe("runCompile: archived scenes (#83)", () => {
  const scene = (chapter: string, prose: string) => `---\nchapter: ${chapter}\n---\n${prose}\n`;
  const BY_CHAPTER: CompileConfig = {
    ...CONFIG,
    sceneSteps: [
      { id: "strip-frontmatter", options: {} },
      { id: "group-by-chapter", options: { level: 2, sceneBreak: "* * *" } },
    ],
    manuscriptSteps: [],
  };

  function archivedProject(
    app: FakeApp,
    scenes: Array<{ title: string; inactive?: boolean }>,
    chapters?: Array<{ id: string; title: string; firstScene?: string }>
  ): Project {
    const p = project(
      app,
      scenes.map((s) => ({ title: s.title, path: `Book/Scenes/${s.title}.md` }))
    );
    scenes.forEach((s, i) => {
      if (s.inactive) p.scenes[i].inactive = true;
    });
    if (chapters) p.inkswell = { chapters };
    return p;
  }

  it("leaves an archived scene out of the manuscript", async () => {
    const app = seededApp();
    const p = archivedProject(app, [{ title: "One", inactive: true }, { title: "Two" }]);
    const result = await runCompile(app.asApp(), p, CONFIG);
    const out = app.vault.raw(result.outputPath) ?? "";
    expect(out).not.toContain("Scene one prose.");
    expect(out).toContain("Scene two prose");
  });

  it("refuses to compile when every scene is archived", async () => {
    const app = seededApp();
    const p = archivedProject(app, [
      { title: "One", inactive: true },
      { title: "Two", inactive: true },
    ]);
    await expect(runCompile(app.asApp(), p, CONFIG)).rejects.toThrow(
      "No scenes with content to compile."
    );
  });

  it("keeps two same-named chapters apart when the scene that anchors the second is archived", async () => {
    const app = new FakeApp({
      "Book/Scenes/A1.md": scene("Alice", "a one"),
      "Book/Scenes/A2.md": scene("Alice", "a two"),
      "Book/Scenes/B1.md": scene("Alice", "b one"),
      "Book/Scenes/B2.md": scene("Alice", "b two"),
    });
    const p = archivedProject(
      app,
      [{ title: "A1" }, { title: "A2" }, { title: "B1", inactive: true }, { title: "B2" }],
      [
        { id: "ch-a", title: "Alice", firstScene: "A1" },
        { id: "ch-b", title: "Alice", firstScene: "B1" },
      ]
    );
    const result = await runCompile(app.asApp(), p, BY_CHAPTER);
    const out = app.vault.raw(result.outputPath) ?? "";
    expect(out).not.toContain("b one");
    // Two chapter headings: the second chapter now opens at B2.
    expect(out.match(/^## Alice$/gm)).toHaveLength(2);
    expect(out.indexOf("b two")).toBeGreaterThan(out.lastIndexOf("## Alice"));
  });
});

describe("runCompile (built-in docx)", () => {
  const DOCX: CompileConfig = { ...DEFAULT_COMPILE_CONFIG, format: "docx" };
  const AUTHOR = { author: { name: "Jane Writer", contact: "jane@example.com" } };
  const both = (app: FakeApp) =>
    project(app, [
      { title: "One", path: "Book/Scenes/One.md" },
      { title: "Two", path: "Book/Scenes/Two.md" },
    ]);

  it("writes a marked .docx next to the index through the binary vault API", async () => {
    const app = seededApp();
    const result = await runCompile(app.asApp(), both(app), DOCX, AUTHOR);
    expect(result.outputPath).toBe("Book/manuscript.docx");
    expect(app.vault.getAbstractFileByPath("Book/manuscript.docx")).toBeInstanceOf(TFile);
    const bytes = app.vault.binary("Book/manuscript.docx");
    expect(bytes && isOwnCompile(bytes)).toBe(true);
    expect(result.builtIn).toEqual({ unsupported: 0, skippedImages: [] });
  });

  it("replaces its own previous output silently", async () => {
    const app = seededApp();
    await runCompile(app.asApp(), both(app), DOCX, AUTHOR);
    await expect(runCompile(app.asApp(), both(app), DOCX, AUTHOR)).resolves.toBeTruthy();
  });

  it("refuses to overwrite a .docx it didn't write (or one re-saved in Word) unless allowed", async () => {
    const app = seededApp();
    app.vault.setBinary("Book/manuscript.docx", new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]));
    await expect(runCompile(app.asApp(), both(app), DOCX, AUTHOR)).rejects.toThrow(OutputExistsError);
    await runCompile(app.asApp(), both(app), DOCX, { ...AUTHOR, allowOverwrite: true });
    expect(isOwnCompile(app.vault.binary("Book/manuscript.docx") ?? new Uint8Array())).toBe(true);
  });

  it("embeds vault images and reports the ones it can't use, never fetching URLs", async () => {
    const app = seededApp();
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 10);
    new DataView(png.buffer).setUint32(20, 10);
    app.vault.setBinary("Book/map.png", png);
    await app.vault.modify(
      app.vault.getAbstractFileByPath("Book/Scenes/Two.md") as TFile,
      "Prose.\n\n![[Book/map.png]]\n\n![](https://example.com/x.png)\n"
    );
    const result = await runCompile(app.asApp(), both(app), DOCX, AUTHOR);
    expect(result.builtIn?.skippedImages).toEqual(["https://example.com/x.png"]);
  });
});

describe("runCompile: paragraphs run together (#104)", () => {
  const PROSE = Array.from({ length: 13 }, (_, i) => `Paragraph ${i + 1}.`).join("\n");
  const app = () =>
    new FakeApp({
      "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n---\n",
      "Book/Scenes/One.md": `---\nstatus: draft\n---\n${PROSE}\n`,
    });
  const run = async (config: CompileConfig) => {
    const a = app();
    return runCompile(a.asApp(), project(a, [{ title: "One", path: "Book/Scenes/One.md" }]), config);
  };

  it("reports the paragraph breaks a Word compile lost", async () => {
    expect((await run({ ...CONFIG, format: "docx" })).runTogether).toBe(12);
  });

  it("reports nothing once the step is on, or when the format keeps line breaks", async () => {
    const sceneSteps = [...CONFIG.sceneSteps, { id: "line-paragraphs", options: {} }];
    expect((await run({ ...CONFIG, format: "docx", sceneSteps })).runTogether).toBeUndefined();
    expect((await run(CONFIG)).runTogether).toBeUndefined();
  });
});

describe("runCompile (built-in epub)", () => {
  const EPUB: CompileConfig = { ...DEFAULT_COMPILE_CONFIG, format: "epub" };
  const AUTHOR = { author: { name: "Jane Writer", contact: "jane@example.com" } };
  const book = (app: FakeApp, cover?: string): Project => ({
    ...project(app, [
      { title: "One", path: "Book/Scenes/One.md" },
      { title: "Two", path: "Book/Scenes/Two.md" },
    ]),
    ...(cover ? { inkswell: { overview: { cover } } as never } : {}),
  });
  const read = (app: FakeApp, path: string, entry: string): string =>
    new TextDecoder().decode(unzip(app.vault.binary(path) ?? new Uint8Array()).get(entry));

  it("writes a marked .epub beside the index and replaces it silently next time", async () => {
    const app = seededApp();
    const result = await runCompile(app.asApp(), book(app), EPUB, AUTHOR);
    expect(result).toMatchObject({ outputPath: "Book/manuscript.epub", builtIn: { unsupported: 0, skippedImages: [] } });
    const opf = read(app, "Book/manuscript.epub", "OEBPS/content.opf");
    expect(opf).toContain("<dc:title>Book</dc:title>");
    expect(opf).toContain("<dc:creator>Jane Writer</dc:creator>");
    expect(opf).toContain("<dc:language>en</dc:language>");
    await expect(runCompile(app.asApp(), book(app), EPUB, AUTHOR)).resolves.toBeTruthy();
  });

  it("asks before replacing an .epub it didn't write", async () => {
    const app = seededApp();
    app.vault.setBinary("Book/manuscript.epub", new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]));
    await expect(runCompile(app.asApp(), book(app), EPUB, AUTHOR)).rejects.toThrow(OutputExistsError);
  });

  it("uses the book's byline, language and cover", async () => {
    const app = seededApp();
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 10);
    new DataView(png.buffer).setUint32(20, 10);
    app.vault.setBinary("Book/Cover%20final.png", png); // a path, so nothing in it is decoded
    const config: CompileConfig = { ...EPUB, docx: { byline: "J. W. Pen" }, epub: { language: "de" } };
    const result = await runCompile(app.asApp(), book(app, "Book/Cover%20final.png"), config, AUTHOR);
    expect(result.builtIn?.skippedImages).toEqual([]);
    const opf = read(app, "Book/manuscript.epub", "OEBPS/content.opf");
    expect(opf).toContain("<dc:creator>J. W. Pen</dc:creator>");
    expect(opf).toContain("<dc:language>de</dc:language>");
    expect(opf).toContain('properties="cover-image"');
  });

  it("some chapters are a book of their own (#112)", async () => {
    const app = seededApp();
    await runCompile(app.asApp(), book(app), EPUB, AUTHOR);
    const excerpt = { paths: new Set(["Book/Scenes/Two.md"]), basename: "manuscript - Two" };
    await runCompile(app.asApp(), book(app), EPUB, { ...AUTHOR, excerpt });
    const id = (path: string) => /<dc:identifier[^>]*>([^<]*)/.exec(read(app, path, "OEBPS/content.opf"))?.[1];
    expect(id("Book/manuscript - Two.epub")).toMatch(/^urn:uuid:/);
    expect(id("Book/manuscript - Two.epub")).not.toBe(id("Book/manuscript.epub"));
    expect(read(app, "Book/manuscript - Two.epub", "OEBPS/section-001.xhtml")).toContain("Scene two prose");
    expect(read(app, "Book/manuscript - Two.epub", "OEBPS/section-001.xhtml")).not.toContain("Scene one prose");
  });
});
