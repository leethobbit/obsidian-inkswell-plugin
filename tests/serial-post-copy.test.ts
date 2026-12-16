/**
 * Copy for posting's text (src/serial/post-copy.ts): never leaks a marker or a
 * comment, keeps to a small tag allowlist, keeps single newlines as line
 * breaks, leaves the opening heading and images out, and hands back the
 * fingerprints of the bodies it copied.
 */
import { describe, expect, it } from "vitest";
import { PostingScene, parseCopyFormat, preparePost } from "../src/serial/post-copy";
import { postedFingerprint } from "../src/serial/posted";
import { DEFAULT_MARKERS, markerSet } from "../src/lib/placeholders";

const one = (body: string, path = "S/Ch 1.md"): PostingScene[] => [{ path, body }];
const post = (body: string) => preparePost(one(body), DEFAULT_MARKERS);

const ALLOWED_TAGS = new Set(["p", "br", "em", "strong", "u", "s", "code", "hr", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);

describe("preparePost: what never reaches readers", () => {
  it("never leaks a marker: shipped, the writer's own, and hidden ones are all left out", () => {
    const set = markerSet({
      hidden: ["dialogue", "mk-2"],
      added: [
        { id: "mk-1", label: "Check", keyword: "CHECK" },
        { id: "mk-2", label: "TK", keyword: "TK" },
      ],
    });
    const body =
      "A [TODO: x] B [RESEARCH: y] C [NOTE] D [DIALOGUE: z] E [SCENE: w]\n\n" +
      "F [CHECK: date] G [check] H [TK] I [tk: later] J\n\n[SCENE: the fight, all of it]";
    const out = preparePost(one(body), set);
    for (const text of [out.html, out.plain]) {
      expect(text).not.toMatch(/\[(TODO|RESEARCH|NOTE|DIALOGUE|SCENE|CHECK|TK)/i);
    }
    expect(out.plain.replace(/\s+/g, " ")).toBe("A B C D E F G H I J");
    // The marker-only paragraph leaves no empty paragraph behind.
    expect(out.html).not.toMatch(/<p>\s*<\/p>/);
    expect(out.todos).toEqual([
      "[TODO: x]",
      "[RESEARCH: y]",
      "[NOTE]",
      "[DIALOGUE: z]",
      "[SCENE: w]",
      "[CHECK: date]",
      "[check]",
      "[TK]",
      "[tk: later]",
      "[SCENE: the fight, all of it]",
    ]);
  });

  it("leaves out %% comments %% and HTML comments, and markers inside comments don't count", () => {
    const out = post("Kept %%cut [TODO: inside]%% text.\n\n%%\nwhole\nblock\n%%\n\nAfter <!-- hidden --> this.");
    expect(out.plain).toBe("Kept  text.\n\nAfter  this.");
    expect(out.html).not.toMatch(/%%|<!--|hidden|whole|inside/);
    expect(out.todos).toEqual([]);
  });

  it("reports marker-shaped tokens the vault doesn't know (they'd be copied as written)", () => {
    const out = post("A [CHEKC: date] and [CHEKC: again] and [TODO: x].");
    expect(out.unknownMarkers).toEqual(["CHEKC"]);
    expect(out.plain).toContain("[CHEKC: date]");
  });

  it("flattens links to what a reader sees, drops note embeds, and leaves images out", () => {
    const out = post(
      "She met [[Mira Vale|Mira]] at [[The Docks]], see [the map](https://x.y).\n\n" +
        "![[map.png|The map]]\n\n" +
        "Inline ![a](pic.jpg) image and a ![[Other note]] embed."
    );
    expect(out.plain).toBe("She met Mira at The Docks, see the map.\n\nInline  image and a  embed.");
    expect(out.images).toBe(2);
    expect(out.html).not.toMatch(/\[\[|\]\]|\]\(|!\[|<img|href/);
  });
});

describe("preparePost: HTML", () => {
  it("renders paragraphs and emphasis as allowlisted tags, nested without repeats", () => {
    const out = post("**Bold with *one* word** and _soft_ ~~gone~~.\n\nSecond paragraph.");
    expect(out.html).toBe(
      "<p><strong>Bold with <em>one</em> word</strong> and <em>soft</em> <s>gone</s>.</p>\n<p>Second paragraph.</p>"
    );
  });

  it("keeps a single newline as a line break, as Obsidian shows it", () => {
    const out = post("Roses are red,\nViolets are blue.\n\nNext.");
    expect(out.html).toBe("<p>Roses are red,<br />Violets are blue.</p>\n<p>Next.</p>");
    expect(out.plain).toBe("Roses are red,\nViolets are blue.\n\nNext.");
  });

  it("escapes prose that looks like markup, and decodes entities once", () => {
    const out = post("Fill in <Insert name> & Tom > Jerry, 5 &lt; 6 &mdash; done.");
    expect(out.html).toBe("<p>Fill in &lt;Insert name&gt; &amp; Tom &gt; Jerry, 5 &lt; 6 — done.</p>");
    expect(out.plain).toBe("Fill in <Insert name> & Tom > Jerry, 5 < 6 — done.");
  });

  it("turns scene breaks into <hr />, and joins a multi-scene chapter with one", () => {
    const out = preparePost(
      [
        { path: "a.md", body: "One.\n\n* * *\n\nTwo." },
        { path: "b.md", body: "   \n" },
        { path: "c.md", body: "Three." },
      ],
      DEFAULT_MARKERS
    );
    expect(out.html).toBe("<p>One.</p>\n<hr />\n<p>Two.</p>\n<hr />\n<p>Three.</p>");
    expect(out.plain).toBe("One.\n\n* * *\n\nTwo.\n\n* * *\n\nThree.");
  });

  it("groups quoted paragraphs in one blockquote and keeps alignment on p", () => {
    const out = post('> Dear Tom,\n>\n> Come home.\n\nShe folded it.\n\n<p align="center">THE END</p>');
    expect(out.html).toBe(
      '<blockquote>\n<p>Dear Tom,</p>\n<p>Come home.</p>\n</blockquote>\n<p>She folded it.</p>\n<p align="center">THE END</p>'
    );
  });

  it("uses only allowlisted tags, with no attribute but align", () => {
    const out = post(
      "# Title\n\nText with `code`, <u>under</u>, <span class=\"x\">span</span>, <font color=red>font</font>.\n\n" +
        "## Part\n\n- a list item\n\n| a | b |\n|---|---|\n| c | d |\n\n> quote\n\n<center>Mid</center>\n\n---"
    );
    for (const m of out.html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) {
      expect(ALLOWED_TAGS.has(m[1].toLowerCase()), m[0]).toBe(true);
      expect(m[2].replace(/\s*\/$/, "").replace(/^\s*align="(center|right|justify)"$/, ""), m[0]).toBe("");
    }
    expect(out.plain).not.toMatch(/[<>]/);
  });
});

describe("preparePost: the title and the rest", () => {
  it("leaves the opening heading out and hands it back; later headings stay", () => {
    const out = post("# Mina runs from the Mages\n\nShe ran.\n\n### Later\n\nMore.");
    expect(out.heading).toBe("Mina runs from the Mages");
    expect(out.html).toBe("<p>She ran.</p>\n<h3>Later</h3>\n<p>More.</p>");
    expect(post("No heading.").heading).toBeNull();
  });

  it("counts the words that are copied", () => {
    expect(post("# Title words\n\nOne two [TODO: not these] three.").words).toBe(3);
  });

  it("hashes each body as read, the way Mark as posted does", () => {
    const scenes = [
      { path: "a.md", body: "One [TODO: x].\r\n" },
      { path: "b.md", body: "\nTwo.\n" },
    ];
    const out = preparePost(scenes, DEFAULT_MARKERS);
    expect([...out.hashes]).toEqual([
      ["a.md", postedFingerprint("One [TODO: x].\r\n")],
      ["b.md", postedFingerprint("\nTwo.\n")],
    ]);
  });

  it("an all-marker scene copies nothing", () => {
    const out = post("[SCENE: they fight]\n\n%% later %%");
    expect(out.plain).toBe("");
    expect(out.html).toBe("");
  });
});

describe("parseCopyFormat", () => {
  it("reads a stored format; anything else is rich text", () => {
    expect(parseCopyFormat("html")).toBe("html");
    expect(parseCopyFormat("plain")).toBe("plain");
    expect(parseCopyFormat("rich")).toBe("rich");
    expect(parseCopyFormat(null)).toBe("rich");
    expect(parseCopyFormat("bbcode")).toBe("rich");
  });
});
