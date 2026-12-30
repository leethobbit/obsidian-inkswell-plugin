/** The built-in EPUB writer: what's in the file, how it splits into chapters, and input that could break it. */
import { describe, expect, it } from "vitest";
import { EpubOptions, bookLanguage, buildEpub, stableUuid } from "../src/compile/epub";
import { layoutBook, splitLevel } from "../src/compile/epub/sections";
import { parseManuscript } from "../src/compile/docx";
import { isOwnCompile } from "../src/compile/docx/zip";
import { assertWellFormed, unzip } from "./fakes/unzip";

const OPTS: EpubOptions = { title: "The Book", author: "Jane Writer", language: "en", identity: "Book/manuscript" };
const NOW = new Date("2026-12-29T10:20:30.456Z");

function png(w = 20, h = 30): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

async function book(md: string, over: Partial<EpubOptions> = {}, images: Record<string, Uint8Array> = {}) {
  const asked: string[] = [];
  const built = await buildEpub(md, { ...OPTS, ...over }, async (src) => (asked.push(src), images[src] ?? null), NOW);
  const files = unzip(built.bytes);
  const read = (name: string): string => new TextDecoder().decode(files.get(name));
  for (const name of files.keys()) if (/\.(?:xhtml|opf|ncx|xml)$/.test(name)) assertWellFormed(read(name).replace("<!DOCTYPE html>\n", ""));
  const bodies = [...files.keys()].filter((n) => /section-/.test(n)).map((n) => read(n).replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, ""));
  return { ...built, files, read, bodies, asked, opf: read("OEBPS/content.opf"), nav: read("OEBPS/nav.xhtml") };
}

const toc = (nav: string): string[] => [...nav.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`);

describe("buildEpub: the package", () => {
  it("starts with an uncompressed mimetype and is marked as ours", async () => {
    const { bytes, files } = await book("# One\n\nText.");
    // Name at byte 30, content right after it: what a reader sniffs.
    expect(new TextDecoder().decode(bytes.subarray(30, 58))).toBe("mimetypeapplication/epub+zip");
    expect(new DataView(bytes.buffer, bytes.byteOffset).getUint16(8, true)).toBe(0); // stored
    expect([...files.keys()][0]).toBe("mimetype");
    expect(isOwnCompile(bytes)).toBe(true);
  });

  it("lists every file once, and every chapter in reading order", async () => {
    const { files, opf } = await book("# One\n\nA.\n\n![](map.png)\n\n# Two\n\nB.", { cover: "cover.png" }, { "map.png": png(), "cover.png": png() });
    const listed = [...opf.matchAll(/<item id="([^"]*)" href="([^"]*)"/g)];
    expect(listed.map((m) => `OEBPS/${m[2]}`).sort()).toEqual(
      [...files.keys()].filter((n) => n.startsWith("OEBPS/") && n !== "OEBPS/content.opf").sort()
    );
    expect(new Set(listed.map((m) => m[1])).size).toBe(listed.length);
    expect([...opf.matchAll(/idref="([^"]*)"/g)].map((m) => m[1])).toEqual(["cover", "title", "s1", "s2"]);
  });

  it("says whose book it is, in what language, and when it was made", async () => {
    const { opf, read } = await book("Text.", { title: ' Salt & "Sea" ', author: "Jane <W>", language: "pt-br" });
    expect(opf).toContain("<dc:title>Salt &amp; &quot;Sea&quot;</dc:title>");
    expect(opf).toContain("<dc:creator>Jane &lt;W&gt;</dc:creator>");
    expect(opf).toContain("<dc:language>pt-BR</dc:language>");
    expect(opf).toContain('<meta property="dcterms:modified">2026-12-29T10:20:30Z</meta>');
    expect(read("OEBPS/title.xhtml")).toContain("Jane &lt;W&gt;");
    expect(read("OEBPS/section-001.xhtml")).toContain('lang="pt-BR" xml:lang="pt-BR"');
  });

  it("does without an author, a title and any text", async () => {
    const { opf, nav, bodies } = await book("", { title: " ", author: " " });
    expect(opf).toContain("<dc:title>Untitled</dc:title>");
    expect(opf).not.toContain("dc:creator");
    expect(bodies).toEqual([]);
    expect(toc(nav)).toEqual(["title.xhtml Untitled"]); // the list can't be empty
  });

  it("keeps the book id between compiles and gives another book another one", () => {
    expect(stableUuid("Book/manuscript\nT\nA")).toBe(stableUuid("Book/manuscript\nT\nA"));
    const ids = new Set(Array.from({ length: 5000 }, (_, i) => stableUuid(`Book ${i}/manuscript\nT\nA`)));
    expect(ids.size).toBe(5000);
    for (const id of [stableUuid(""), stableUuid("é"), ...ids]) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it("falls back to English for a language code readers wouldn't take", () => {
    expect(bookLanguage("zh_tw")).toBe("zh-TW");
    expect(bookLanguage("not a language")).toBe("en");
    expect(bookLanguage("")).toBe("en");
  });

  it("turns the pages the other way for right-to-left books", async () => {
    const arabic = await book("# واحد\n\nنص", { language: "ar" });
    expect(arabic.opf).toContain('page-progression-direction="rtl"');
    expect(arabic.read("OEBPS/section-001.xhtml")).toContain('dir="rtl"');
    expect((await book("# One")).opf).not.toContain("rtl");
  });
});

describe("buildEpub: chapters", () => {
  it("starts a file per chapter, drops the scene break at its edges and keeps the ones inside", async () => {
    const { bodies, nav } = await book("Epigraph.\n\n* * *\n\n# One\n\nA.\n\n* * *\n\nB.\n\n* * *\n\n# Two\n\nC.");
    expect(bodies).toHaveLength(3);
    expect(bodies.map((b) => b.match(/class="break"/g)?.length ?? 0)).toEqual([0, 1, 0]);
    expect(toc(nav)).toEqual(["section-002.xhtml One", "section-003.xhtml Two"]);
  });

  it("doesn't indent the first paragraph of a chapter or scene", async () => {
    const { bodies } = await book("# One\n\nA.\n\nB.\n\n* * *\n\nC.\n\nD.");
    expect([...bodies[0].matchAll(/<p[^>]*>[^<]*<\/p>/g)].map((m) => m[0])).toEqual([
      '<p class="first">A.</p>',
      "<p>B.</p>",
      '<p class="break">* * *</p>',
      '<p class="first">C.</p>',
      "<p>D.</p>",
    ]);
  });

  const level = (md: string, fromSteps?: number) => splitLevel(parseManuscript(md).blocks, fromSteps);
  it("breaks at the level the compile gives chapters, else at the first level used twice", () => {
    expect(level("# Part\n\n## One\n\n## Two\n\n# Part", 2)).toBe(2);
    expect(level("# My Novel\n\n## One\n\n## Two")).toBe(2);
    expect(level("# One\n\n## Monday\n\n## Tuesday\n\n# Two")).toBe(1);
    // One chapter compiled on its own: its day headings aren't chapters.
    expect(level("# Two\n\n## Monday\n\n## Tuesday", 1)).toBe(1);
    // The step is on, but no scene has a chapter.
    expect(level("## One\n\n## Two", 1)).toBe(2);
    expect(level("No headings.")).toBe(1);
  });

  it("nests the contents list by heading, one level below the chapters", () => {
    const { toc: tree, sections, anchors } = layoutBook(
      parseManuscript("# Part One\n\n## One\n\n### Monday\n\nText.\n\n#### Noon\n\n## Two\n\n# Part Two\n\n## Three").blocks,
      2
    );
    const show = (es: typeof tree): unknown[] => es.map((e) => (e.children.length ? [e.label, show(e.children)] : e.label));
    expect(show(tree)).toEqual([["Part One", [["One", ["Monday"]], "Two"]], ["Part Two", ["Three"]]]);
    expect(sections.map((s) => s.title)).toEqual(["Part One", "One", "Two", "Part Two", "Three"]);
    expect([...anchors.values()]).toEqual(["h1"]);
    expect(tree[0].children[0].children[0].href).toBe("section-002.xhtml#h1");
  });

  it("leaves out headings without text", async () => {
    const { nav, bodies } = await book("# One\n\nA.\n\n#  \n\nB.");
    expect(bodies).toHaveLength(1);
    expect(toc(nav)).toEqual(["section-001.xhtml One"]);
  });
});

describe("buildEpub: text and pictures", () => {
  it("keeps every word of input that could break the file, and drops only characters XML forbids", async () => {
    const md = [
      'A & B <b>bold</b> <TK> "q" \u0001x&#1;y&#xFFFF;z \ud800 end',
      "> quote one\n>\n> quote **two**",
      "- a\n    - b\n- c\n\n3. three",
      '<p align="right">Right<br>two</p>',
      "| h1 | h2 |\n|---|---|\n| <c> | d |",
      "```\nif (a < b && c)\n```",
      "*open **nested*** ~~s~~ <u>u</u> `x<y`",
    ].join("\n\n");
    const { bodies, unsupported } = await book(md);
    const words = bodies.join(" ").replace(/<[^>]*>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    for (const w of ["A & B", "bold", "<TK>", '"q"', "xyz", "end", "quote one", "two", "three", "Right", "h1 · h2", "<c> · d", "if (a < b && c)", "open", "nested", "x<y"]) {
      expect(words).toContain(w);
    }
    expect(bodies[0]).toContain('<p class="right">Right<br />two</p>');
    expect(bodies[0]).toContain('<ol start="3">');
    expect(bodies[0]).not.toMatch(/align=/);
    expect(unsupported).toBe(2);
  });

  it("puts each picture in once and names the ones it can't use, the cover included", async () => {
    const md = "# One\n\n![A \"map\"](map.png)\n\n![](map.png)\n\n![](gone.png)\n\n![](gone.png)\n\n# Two\n\n![](old.webp)\n\n# Three\n\nEnd.";
    const built = await book(md, { cover: "cover.webp" }, { "map.png": png(), "old.webp": new Uint8Array([1, 2, 3]), "cover.webp": new Uint8Array(40) });
    expect(built.skippedImages).toEqual(["cover.webp", "gone.png", "old.webp"]);
    expect(built.asked).toEqual(["cover.webp", "map.png", "gone.png", "old.webp"]);
    expect([...built.files.keys()].filter((n) => /images\//.test(n))).toEqual(["OEBPS/images/image1.png"]);
    expect(built.bodies[0].match(/<img /g)).toHaveLength(2);
    expect(built.bodies[0]).toContain('alt="A &quot;map&quot;"');
    expect(built.files.has("OEBPS/cover.xhtml")).toBe(false);
    expect(built.opf).not.toContain("cover");
  });

  it("a picture left out leaves no trace: no empty chapter, and the paragraph after it is still indented", async () => {
    const { bodies } = await book("![](gone.png)\n\n# One\n\nA.\n\n![](gone.png)\n\nB.");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('<p class="first">A.</p>\n<p>B.</p>');
  });

  it("marks the cover for old and new readers and scales it by its own shape", async () => {
    const { opf, read } = await book("# One", { cover: "c.png" }, { "c.png": png(600, 900) });
    expect(opf).toContain('<item id="cover-image" href="images/cover-image.png" media-type="image/png" properties="cover-image"/>');
    expect(opf).toContain('<meta name="cover" content="cover-image"/>');
    expect(opf).toContain('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml" properties="svg"/>');
    expect(read("OEBPS/cover.xhtml")).toContain('viewBox="0 0 600 900"');
  });
});
