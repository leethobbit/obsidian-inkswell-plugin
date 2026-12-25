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

const ALLOWED_TAGS = new Set([
  "p", "br", "em", "strong", "u", "s", "code", "hr", "blockquote", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
]);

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
    expect(out.plain).toBe("A B C D E\n\nF G H I J");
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
    expect(out.plain).toBe("Kept text.\n\nAfter this.");
    expect(out.html).not.toMatch(/%%|<!--|hidden|whole|inside/);
    expect(out.todos).toEqual([]);
  });

  it("closes the gap a left-out marker leaves: one space, not two", () => {
    const out = post("She walked in [TODO: describe] and sat.");
    expect(out.plain).toBe("She walked in and sat.");
    expect(out.html).toBe("<p>She walked in and sat.</p>");
  });

  it("takes the space before a left-out marker that ends a sentence or a clause", () => {
    expect(post("She walked in [TODO: the room]. Then [NOTE], quietly [RESEARCH: x]!").plain).toBe(
      "She walked in. Then, quietly!"
    );
  });

  it("keeps italics whole when a left-out marker opens or closes them", () => {
    const out = post("*She wondered [TODO: what]* and *[NOTE: x] went* on.");
    expect(out.plain).toBe("She wondered and went on.");
    expect(out.html).toBe("<p><em>She wondered</em> and <em>went</em> on.</p>");
  });

  it("a marker on its own line inside a paragraph doesn't split the paragraph", () => {
    const out = post("**March 7th:** up??\n[TODO: one more text]\r\n**Dan Heng:** No.\n%%\naside\n%%\nEnd.\n\n[NOTE]\n\nNext.");
    expect(out.html).toBe(
      "<p><strong>March 7th:</strong> up??<br /><strong>Dan Heng:</strong> No.<br />End.</p>\n<p>Next.</p>"
    );
  });

  it("keeps the spacing the writer typed everywhere else", () => {
    const out = post("Two  spaces stay.  So do these [TODO: x] ones, and 他走了[TODO: 补充]。 [NOTE]Joined.");
    expect(out.plain).toBe("Two  spaces stay.  So do these ones, and 他走了。 Joined.");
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
    expect(out.plain).toBe("She met Mira at The Docks, see the map.\n\nInline image and a embed.");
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

  it("makes a list a real list: one <ul>, items without gaps, emphasis kept", () => {
    const out = post("Pack:\n\n- the **coat**\n- the *sunglasses*\n\nThen go.");
    expect(out.html).toBe(
      "<p>Pack:</p>\n<ul>\n<li>the <strong>coat</strong></li>\n<li>the <em>sunglasses</em></li>\n</ul>\n<p>Then go.</p>"
    );
    expect(out.plain).toBe("Pack:\n\n• the coat\n• the sunglasses\n\nThen go.");
  });

  it("nests an indented item inside its parent item", () => {
    const out = post("- One\n- Two\n  - Nested\n    - Deeper\n- Three");
    expect(out.html).toBe(
      "<ul>\n<li>One</li>\n<li>Two<ul>\n<li>Nested<ul>\n<li>Deeper</li>\n</ul></li>\n</ul></li>\n<li>Three</li>\n</ul>"
    );
    expect(out.plain).toBe("• One\n• Two\n  • Nested\n    • Deeper\n• Three");
  });

  it("numbers with <ol>, keeps a list's first number, and splits bullets from numbers", () => {
    const out = post("- Bullet\n1. First\n2. Second\n\nBreak.\n\n3) Third\n4) Fourth");
    expect(out.html).toBe(
      "<ul>\n<li>Bullet</li>\n</ul>\n<ol>\n<li>First</li>\n<li>Second</li>\n</ol>\n<p>Break.</p>\n" +
        '<ol start="3">\n<li>Third</li>\n<li>Fourth</li>\n</ol>'
    );
    expect(out.plain).toBe("• Bullet\n1. First\n2. Second\n\nBreak.\n\n3) Third\n4) Fourth");
  });

  it("keeps a loose list (blank lines between items) as one list, and closes it before a quote", () => {
    const out = post("- One\n\n- Two\n\n> Quoted.");
    expect(out.html).toBe("<ul>\n<li>One</li>\n<li>Two</li>\n</ul>\n<blockquote>\n<p>Quoted.</p>\n</blockquote>");
  });

  it("uses only allowlisted tags, with no attribute but align and a list's start", () => {
    const out = post(
      "# Title\n\nText with `code`, <u>under</u>, <span class=\"x\">span</span>, <font color=red>font</font>.\n\n" +
        "## Part\n\n- a list item\n  - nested\n\n5. numbered\n\n| a | b |\n|---|---|\n| c | d |\n\n> quote\n\n<center>Mid</center>\n\n---"
    );
    for (const m of out.html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) {
      expect(ALLOWED_TAGS.has(m[1].toLowerCase()), m[0]).toBe(true);
      expect(
        m[2]
          .replace(/\s*\/$/, "")
          .replace(/^\s*align="(center|right|justify)"$/, "")
          .replace(/^\s*start="\d+"$/, ""),
        m[0]
      ).toBe("");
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
