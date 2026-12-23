import { describe, expect, it } from "vitest";
import { readMarkdown, rewriteMarkdownImages } from "../src/import/md-read";
import { detectRules, splitPlan } from "../src/import/split";
import type { ImportRun, ReadResult, SourcePara } from "../src/import/types";

const slice = (r: ReadResult, p: SourcePara) => r.source!.slice(p.src![0], p.src![1]);
const slices = (r: ReadResult) => r.paras.map((p) => slice(r, p));
const plainText = (p: SourcePara) => p.runs.map((x: ImportRun) => ("text" in x ? x.text : "br" in x ? "\n" : "")).join("");

/** A scene body as the Markdown renderer cuts it: the source from its first paragraph to its last. */
const sceneSlice = (r: ReadResult, body: number[]) =>
  body.length ? r.source!.slice(r.paras[body[0]].src![0], r.paras[body[body.length - 1]].src![1]) : "";

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";

describe("readMarkdown: paragraphs and offsets", () => {
  it("every paragraph carries its exact source slice", () => {
    const md = "# Chapter 1\n\nFirst line\nsecond line.\n\n* * *\n\nNext *scene*.\n";
    const r = readMarkdown(md);
    expect(r.from).toBe("md");
    expect(r.source).toBe(md);
    expect(slices(r)).toEqual(["# Chapter 1", "First line\nsecond line.", "* * *", "Next *scene*."]);
    expect(r.paras.map((p) => [p.kind, p.level ?? null])).toEqual([["para", 1], ["para", null], ["rule", null], ["para", null]]);
    expect(r.paras[3].runs).toEqual([{ text: "Next " }, { text: "scene", italic: true }, { text: "." }]);
    expect(plainText(r.paras[1])).toBe("First line second line.");
  });

  it("CRLF line endings: offsets exclude the \\r", () => {
    const md = "# One\r\n\r\nHello there.\r\nStill here.\r\n";
    const r = readMarkdown(md);
    expect(slices(r)).toEqual(["# One", "Hello there.\r\nStill here."]);
  });

  it("a BOM is not text", () => {
    const r = readMarkdown("\ufeff# One\n\nText.");
    expect(slices(r)).toEqual(["# One", "Text."]);
    expect(r.paras[0].level).toBe(1);
  });

  it("ATX headings 1–6, closing hashes stripped from the text", () => {
    const r = readMarkdown("# A\n\n## B ##\n\n###### F\n\n####### seven\n");
    expect(r.paras.map((p) => [p.level ?? null, plainText(p)])).toEqual([[1, "A"], [2, "B"], [6, "F"], [null, "####### seven"]]);
  });

  it("hard line breaks (two spaces or \\) become {br}", () => {
    const r = readMarkdown("Roses are red,  \nviolets are blue\\\nend");
    expect(r.paras[0].runs).toEqual([{ text: "Roses are red," }, { br: true }, { text: "violets are blue" }, { br: true }, { text: "end" }]);
  });
});

describe("readMarkdown: setext vs --- (plan §6.1)", () => {
  it("--- under a paragraph line is a setext heading; after a blank line it's a break", () => {
    const md = "Chapter One\n---\n\nShe ran.\n\n---\n\nShe stopped.\n";
    const r = readMarkdown(md);
    expect(r.paras.map((p) => [p.kind, p.level ?? null, slice(r, p)])).toEqual([
      ["para", 2, "Chapter One\n---"],
      ["para", null, "She ran."],
      ["rule", null, "---"],
      ["para", null, "She stopped."],
    ]);
    expect(r.paras[0].runs).toEqual([{ text: "Chapter One" }]);
    expect(r.paras[2].rule).toBe("markdown");
  });

  it("=== under a paragraph is a level-1 heading; a multi-line setext heading joins its lines", () => {
    const r = readMarkdown("The Long\nTitle\n===\n\nText.");
    expect(r.paras[0].level).toBe(1);
    expect(plainText(r.paras[0])).toBe("The Long Title");
    expect(slice(r, r.paras[0])).toBe("The Long\nTitle\n===");
  });

  it("--- right after a heading or list item is a break, never a setext underline", () => {
    const r = readMarkdown("# One\n---\nText.\n\n- item\n---\n");
    expect(r.paras.map((p) => p.kind)).toEqual(["para", "rule", "para", "para", "rule"]);
  });

  it("*** and ___ interrupt a paragraph (no blank line needed)", () => {
    const r = readMarkdown("End of scene.\n***\nNew scene.");
    expect(r.paras.map((p) => [p.kind, slice(r, p)])).toEqual([
      ["para", "End of scene."],
      ["rule", "***"],
      ["para", "New scene."],
    ]);
  });

  it("thematic-break variants are rules; text ornaments stay paragraphs for patterns.ts", () => {
    const md = ["***", "* * *", "- - -", "___", "#", "§", "~~~", "oOo", "\\*\\*\\*", "⁂"].join("\n\n");
    const r = readMarkdown(md);
    expect(r.paras.map((p) => p.kind)).toEqual(["rule", "rule", "rule", "rule", "para", "para", "para", "para", "para", "para"]);
    expect(plainText(r.paras[8])).toBe("***");
  });

  it("an ornament line inside a paragraph stands on its own", () => {
    const r = readMarkdown("Last line.\noOo\nFirst line.");
    expect(slices(r)).toEqual(["Last line.", "oOo", "First line."]);
  });
});

describe("readMarkdown: front matter", () => {
  it("YAML front matter → meta, not prose", () => {
    const md = '---\ntitle: "The Glass Harbor"\nauthor: Jane Roe\ntags: [a, b]\n---\n\n# Chapter 1\n\nText.\n';
    const r = readMarkdown(md);
    expect(r.meta).toEqual({ title: "The Glass Harbor", creator: "Jane Roe" });
    expect(slices(r)).toEqual(["# Chapter 1", "Text."]);
  });

  it("author as a YAML list or flow sequence", () => {
    expect(readMarkdown("---\nauthor:\n  - Jane Roe\n  - Sam\n---\nx").meta.creator).toBe("Jane Roe");
    expect(readMarkdown("---\nauthor: [Jane Roe, Sam]\n---\nx").meta.creator).toBe("Jane Roe");
  });

  it("a leading --- pair around prose is a scene divider, not front matter", () => {
    const md = "---\nShe woke before dawn.\n---\nThe harbor was quiet.";
    const r = readMarkdown(md);
    expect(r.meta).toEqual({});
    expect(r.paras[0].kind).toBe("rule");
    expect(slices(r).join("|")).toContain("She woke before dawn.");
  });
});

describe("readMarkdown: blocks", () => {
  it("block quotes, lists, tables, aligned HTML and fenced code", () => {
    const md = [
      "> Quoted line one",
      "> line two",
      "",
      "- item one",
      "  continued",
      "  1. nested",
      "",
      "| A | B |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      '<p align="center">Centered</p>',
      "",
      "```",
      "# not a heading",
      "",
      "***",
      "```",
    ].join("\n");
    const r = readMarkdown(md);
    expect(r.paras.map((p) => p.kind)).toEqual(["para", "para", "para", "table", "para", "para"]);
    expect(r.paras[0].role).toBe("quote");
    expect(plainText(r.paras[0])).toBe("Quoted line one line two");
    expect(r.paras[1].list).toEqual({ depth: 0, ordered: false });
    expect(plainText(r.paras[1])).toBe("item one continued");
    expect(r.paras[2].list).toEqual({ depth: 1, ordered: true });
    expect(r.paras[3].rows).toEqual([[[{ text: "A" }], [{ text: "B" }]], [[{ text: "1" }], [{ text: "2" }]]]);
    expect(slice(r, r.paras[3])).toBe("| A | B |\n|---|---|\n| 1 | 2 |");
    expect(r.paras[4].align).toBe("center");
    expect(plainText(r.paras[4])).toBe("Centered");
    expect(slice(r, r.paras[5])).toBe("```\n# not a heading\n\n***\n```");
    expect(r.paras[5].level).toBeUndefined();
  });

  it("2+ blank lines become that many empty paragraphs; one blank line only separates", () => {
    const r = readMarkdown("A.\n\nB.\n\n\n\nC.\n\n\n");
    expect(r.paras.map((p) => (p.empty ? "_" : plainText(p)))).toEqual(["A.", "B.", "_", "_", "_", "C."]);
    expect(r.paras[2].src).toEqual([7, 7]); // the first of the three blank lines
  });

  it("an &nbsp; line is an empty paragraph", () => {
    const r = readMarkdown("A.\n\n&nbsp;\n\nB.");
    expect(r.paras[1].empty).toBe(true);
  });

  it("page-break markers mark the next paragraph and aren't prose", () => {
    const r = readMarkdown('A.\n\n\\newpage\n\nB.\n\n<div style="page-break-after: always"></div>\n\nC.');
    expect(r.paras.map((p) => [plainText(p), p.breakBefore ?? null])).toEqual([["A.", null], ["B.", "page"], ["C.", "page"]]);
  });

  it("a fenced code block is never a scene break or a chapter line", () => {
    // Each chapter carries ≥ 20 words, so its "Chapter N" line is a strong one.
    const long = "The rain kept on through the night and the river rose over the old stone wall by the mill.";
    const md = `Chapter 1\n\n${long}\n\n\`\`\`\nChapter 2\n\`\`\`\n\nMore.\n\n\`\`\`\n***\n\`\`\`\n\nEven more.\n\nChapter 2\n\n${long}`;
    const r = readMarkdown(md);
    const p = splitPlan(r, detectRules(r, "novel"));
    expect(p.rules.chapters).toEqual({ by: "lines" });
    expect(p.chapters.map((c) => [c.title, c.scenes.length])).toEqual([["Chapter 1", 1], ["Chapter 2", 1]]);
    expect(p.chapters[0].scenes[0].body).toHaveLength(5);
  });

  it("a 'Chapter 2' line opening a paragraph is split off", () => {
    const r = readMarkdown("Chapter 2\nIt rained all day.\nThen it stopped.");
    expect(slices(r)).toEqual(["Chapter 2", "It rained all day.\nThen it stopped."]);
  });

  it("a text file with one paragraph per line (no blank lines) is read line by line", () => {
    const lines: string[] = [];
    for (let c = 1; c <= 3; c++) {
      lines.push(`Chapter ${c}`);
      for (let k = 0; k < 8; k++) lines.push(`Line ${k} of chapter ${c}, with a few more words to make it prose.`);
    }
    const md = lines.join("\n");
    const r = readMarkdown(md);
    expect(r.paras).toHaveLength(27);
    const p = splitPlan(r, detectRules(r, "novel"));
    expect(p.chapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(p.chapters[0].scenes[0].body).toHaveLength(8);
  });
});

describe("readMarkdown: images (plan §5)", () => {
  it("decodes Google Docs' data-URI reference definitions; they're never prose", () => {
    const md = `Text before.\n\n![][image1]\n\nText ![a chart][image2] inline.\n\n[image1]: <data:image/png;base64,${PNG_B64}>\n\n[image2]: <data:image/jpeg;base64,${PNG_B64}>\n`;
    const r = readMarkdown(md);
    expect([...r.images.keys()]).toEqual(["ref:image1", "ref:image2"]);
    expect(r.images.get("ref:image1")).toMatchObject({ name: "image1.png", mime: "image/png" });
    expect(r.images.get("ref:image2")?.name).toBe("image2.jpg");
    expect(r.images.get("ref:image1")?.data.slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(r.paras).toHaveLength(3);
    expect(r.paras[1].kind).toBe("image");
    expect(r.paras[1].runs).toEqual([{ image: "ref:image1" }]);
    expect(r.paras[2].runs).toEqual([{ text: "Text " }, { image: "ref:image2", alt: "a chart" }, { text: " inline." }]);
    for (const p of r.paras) expect(slice(r, p)).not.toContain("base64");
  });

  it("inline data URIs decode too, and the renderer helper swaps every decoded image for an embed", () => {
    const md = `# One\n\nHere ![x](data:image/png;base64,${PNG_B64}) and ![][image1] and ![other](pic.png).\n\n[image1]: <data:image/gif;base64,R0lGODlhAQABAAAAACw=>`;
    const r = readMarkdown(md);
    expect(r.images.size).toBe(2);
    const inline = [...r.images.entries()].find(([k]) => k.startsWith("data@"));
    expect(inline?.[1].name).toBe("image-1.png");
    const p = r.paras[1];
    const out = rewriteMarkdownImages(r, p.src![0], p.src![1], (key) => `![[Images/${r.images.get(key)!.name}]]`);
    expect(out).toBe("Here ![[Images/image-1.png]] and ![[Images/image1.gif]] and ![other](pic.png).");
  });

  it("undecodable or unsupported data images are counted and never reach a scene", () => {
    const md = "A ![](data:image/x-emf;base64,AAAA) b.\n\n![][e1]\n\n[e1]: <data:image/x-wmf;base64,AAAA>";
    const r = readMarkdown(md);
    expect(r.images.size).toBe(0);
    expect(r.omissions.unsupportedImages).toEqual(["e1", "image/x-emf"]);
    expect(plainText(r.paras[0])).toBe("A  b.");
    // Scenes are cut from paragraphs; the definition line belongs to none.
    const out = r.paras.map((p) => rewriteMarkdownImages(r, p.src![0], p.src![1], () => "EMBED")).join("\n\n");
    expect(out).not.toContain("base64");
    expect(out).not.toContain("![][e1]");
  });

  it("image names are unique, case-insensitively", () => {
    const md = `![][a]\n\n![][A b]\n\n[a]: <data:image/png;base64,${PNG_B64}>\n[A b]: <data:image/png;base64,${PNG_B64}>\n[A-B]: data:image/png;base64,${PNG_B64}\n`;
    const r = readMarkdown(md);
    expect([...r.images.values()].map((i) => i.name)).toEqual(["a.png", "A-b.png", "A-B-2.png"]);
  });
});

describe("readMarkdown → splitPlan: byte preservation", () => {
  const md = [
    "---",
    "title: Salt",
    "---",
    "",
    "# Salt",
    "",
    "Copyright 2026 Jane Roe. All rights reserved.",
    "",
    "## Chapter 1: Salt",
    "",
    "*She* didn't look back.  ",
    "Not once.",
    "",
    "> A letter, quoted.",
    "",
    "* * *",
    "",
    "By noon the harbor[^1] was empty — “quiet”, she said.",
    "",
    "## Chapter 2",
    "Rain.",
    "",
    "oOo",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "Wet *and* \\*cold\\*.",
    "",
    "## Acknowledgments",
    "",
    "Thanks.",
    "",
  ].join("\r\n");

  it("every scene body is an exact slice of the source; headings and breaks are not in it", () => {
    const r = readMarkdown(md);
    const p = splitPlan(r, detectRules(r, "novel"));
    expect(p.suggestedTitle).toBe("Salt");
    expect(p.chapters.map((c) => [c.title, c.scenes.length])).toEqual([["Chapter 1: Salt", 2], ["Chapter 2", 2]]);
    const bodies = p.chapters.flatMap((c) => c.scenes.map((s) => sceneSlice(r, s.body)));
    expect(bodies).toEqual([
      "*She* didn't look back.  \r\nNot once.\r\n\r\n> A letter, quoted.",
      "By noon the harbor[^1] was empty — “quiet”, she said.",
      "Rain.",
      "| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\nWet *and* \\*cold\\*.",
    ]);
    for (const b of bodies) {
      expect(md.includes(b)).toBe(true);
      expect(b).not.toMatch(/^#|\* \* \*|oOo/m);
    }
    // "# Salt" and the copyright line share a chunk (no page break in Markdown): skipped together.
    expect(p.segments.map((s) => [s.kind, s.action, s.title])).toEqual([
      ["copyright", "skip", "Salt"],
      ["back-matter", "skip", "Acknowledgments"],
    ]);
  });

  it("serial: one scene per chapter, the ornament stays in the slice", () => {
    const r = readMarkdown(md);
    const p = splitPlan(r, detectRules(r, "serial"));
    expect(sceneSlice(r, p.chapters[1].scenes[0].body)).toContain("oOo");
  });
});
