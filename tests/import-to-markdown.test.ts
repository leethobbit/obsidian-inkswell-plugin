/**
 * Importer, stage 3 (plan §10 "to-markdown"): runs → Markdown with minimal
 * escaping that round-trips through compile's own parser, block structure,
 * footnotes, comments as to-do markers, and the byte-preserving Markdown path.
 * Every fixture also runs the never-drops-prose invariant.
 */
import { describe, expect, it } from "vitest";
import { parseInline, parseManuscript, type Run, type TextRun } from "../src/compile/docx/blocks";
import { flattenLinkSyntax } from "../src/compile/steps";
import { readMarkdown } from "../src/import/md-read";
import { defaultIsBreak, renderScene, type SceneRenderOptions } from "../src/import/to-markdown";
import type { ImportRun, ImportTextRun, ReadResult, SourcePara } from "../src/import/types";
import { buildSyntaxIntents } from "../src/lib/markdown-syntax";
import { findGaps, markerSet, scanPlaceholders, stripPlaceholders } from "../src/lib/placeholders";
import { expectNoProseDropped } from "./helpers/import-invariant";
import { chapter, docxRead, image, mdRead, onePlan, para, planOf, scene, t } from "./helpers/import-read";

const OPTS: SceneRenderOptions = { comments: "notes", imageLink: (key) => `Images/${key}.png` };

/** Render every paragraph of `read` as one scene, after checking the invariant over it. */
function render(read: ReadResult, opts: Partial<SceneRenderOptions> = {}): string {
  const full = { ...OPTS, ...opts };
  expectNoProseDropped(read, onePlan(read, { rules: { ...onePlan(read).rules, comments: full.comments } }), full);
  return renderScene(read, read.paras.map((_, i) => i), full).markdown;
}

/** One paragraph of runs → its Markdown. */
const md = (runs: ImportRun[] | string, more: Partial<SourcePara> = {}) => render(docxRead([para(runs, more)]));

/** What compile reads back from one rendered single-line paragraph. */
const readBack = (markdown: string): Run[] => parseInline(flattenLinkSyntax(markdown));

describe("minimal escaping", () => {
  // [source text, expected Markdown]
  const cases: [string, string][] = [
    ["Plain prose, with commas.", "Plain prose, with commas."],
    ["f***ing hell", "f\\*\\*\\*ing hell"],
    ["*not italic*", "\\*not italic\\*"],
    ["5 * 3 = 15", "5 * 3 = 15"],
    ["snake_case stays", "snake_case stays"],
    ["_underscored_", "\\_underscored\\_"],
    ["about ~5 miles", "about ~5 miles"],
    ["~~struck~~", "\\~\\~struck\\~\\~"],
    ["a==b", "a\\=\\=b"],
    ["x = y", "x = y"],
    ["use `code` here", "use \\`code\\` here"],
    ["C:\\Users\\Dan", "C:\\Users\\Dan"],
    ["a\\*", "a\\\\\\*"],
    ["[sic] and [redacted]", "[sic] and [redacted]"],
    ["[[not a link]]", "[\\[not a link]]"],
    ["[text](url)", "[text]\\(url)"],
    ["a footnote [^1] lookalike", "a footnote \\[^1] lookalike"],
    ["<b>not bold</b>", "\\<b>not bold\\</b>"],
    ["a < b and <3", "a < b and <3"],
    ["AT&T and &amp;", "AT&T and &amp;amp;"],
    ["#hashtag in a text", "\\#hashtag in a text"],
    ["#1 fan of C#", "#1 fan of C#"],
    ["She said: “Fine.” — and left…", "She said: “Fine.” — and left…"],
    ["l'homme, rock-'n'-roll", "l'homme, rock-'n'-roll"],
    ["Prix : 5 €\u00a0?", "Prix : 5 €\u00a0?"],
  ];
  for (const [src, want] of cases) {
    it(`${JSON.stringify(src)} → ${JSON.stringify(want)}`, () => {
      const out = md(src);
      expect(out).toBe(want);
      expect(readBack(out)).toEqual([{ text: src }]);
    });
  }

  // Line-start syntax is escaped only at the start of a line.
  const lineStart: [string, string][] = [
    ["# not a heading", "\\# not a heading"],
    ["#", "\\#"],
    ["- not a list", "\\- not a list"],
    ["+ not a list", "\\+ not a list"],
    ["* not a list", "\\* not a list"],
    ["> not a quote", "\\> not a quote"],
    [">not a quote either", "\\>not a quote either"],
    ["§", "<span>§</span>"],
    ["1984. It was a cold day.", "1984\\. It was a cold day."],
    ["3) third", "3\\) third"],
    ["---", "\\---"],
    ["- - -", "\\- - -"],
    ["===", "\\=\\=\\="],
    ["[1]: Smith, 2003", "\\[1]: Smith, 2003"],
    ["| --- | --- |", "| \\--- | --- |"],
  ];
  for (const [src, want] of lineStart) {
    it(`line start: ${JSON.stringify(src)} → ${JSON.stringify(want)}`, () => {
      // "#" and "---" alone are scene breaks by default; here they're prose.
      const out = render(docxRead([para(src)]), { isBreak: (p) => p.kind === "rule" });
      expect(out).toBe(want);
      // Compile's block parser keeps it a plain paragraph with the same text.
      const blocks = parseManuscript(out).blocks;
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toMatchObject({ kind: "para", runs: [{ text: src }] });
      expect(blocks[0]).not.toHaveProperty("list");
    });
  }

  it("writes code that opens a line and holds `` as text (its ``` fence would open a code block)", () => {
    const out = md([t("``x", "code"), t(" after")]);
    expect(out).toBe("\\`\\`x after");
    expect(parseManuscript(out).blocks).toEqual([{ kind: "para", runs: [{ text: "``x after" }] }]);
    // Anywhere else it stays code.
    expect(md([t("see "), t("``x", "code")])).toBe("see ``` ``x ```");
  });

  it("leaves the same characters alone mid-line", () => {
    expect(md("In 1984. It was. A - b + c > d")).toBe("In 1984. It was. A - b + c > d");
  });

  it("trims line-edge whitespace (a leading tab would start a code block)", () => {
    expect(md("\tIndented first line.  ")).toBe("Indented first line.");
    expect(md("    four spaces")).toBe("four spaces");
  });

  it("Write shows escaped text without emphasis, code, links or tags", () => {
    for (const src of ["f***ing", "*a*", "_a_", "~~a~~", "`a`", "[[a]]", "<b>a</b>"]) {
      const out = md(src);
      const intents = buildSyntaxIntents(out, []).filter((i) => i.type !== "line");
      expect(intents, out).toEqual([]);
    }
  });
});

describe("escaping against what's written beside the text", () => {
  const notes = new Map<string, ImportRun[][]>([["fn1", [[t("Note.")]]]]);
  const comments = new Map([["c", { text: "check" }]]);
  const one = (runs: ImportRun[], opts: Partial<SceneRenderOptions> = {}) =>
    render(docxRead([para(runs)], { notes, comments }), opts).split("\n")[0];

  it("keeps brackets around a footnote reference from making [[…]] or ![…]", () => {
    expect(one([t("see ["), { note: "fn1" }, t("]")])).toBe("see \\[[^1]\\]");
    expect(one([t("wow!"), { note: "fn1" }])).toBe("wow\\![^1]");
    // Ordinary text beside a reference stays as it is.
    expect(one([t("end."), { note: "fn1" }, t(" (see)")])).toBe("end.[^1] (see)");
  });

  it("keeps parentheses after a footnote reference or comment from making a link", () => {
    expect(one([t("x"), { note: "fn1" }, t("(y)")])).toBe("x[^1]\\(y)");
    expect(one([t("x"), { comment: "c" }, t("(y)")])).toBe("x[NOTE: check]\\(y)");
  });

  it("writes a link after ! as <a> (compile keeps `\\![text](url)` as an image)", () => {
    const out = one([t("Go!"), { text: "here", href: "https://e.x" }]);
    expect(out).toBe('Go!<a href="https://e.x">here</a>');
    expect(readBack(out)).toEqual([{ text: "Go!here" }]);
  });

  it("a comment left out doesn't split the formatting around it", () => {
    expect(one([t("a", "bold"), { comment: "c" }, t("b", "bold")], { comments: "omit" })).toBe("**ab**");
  });

  it("moves a marker inside a formatted word to the word's end (compile strips markers)", () => {
    // `*the quick*[NOTE]*brown*` would reach compile as `*the quick**brown*`.
    const cases: [ImportRun[], string][] = [
      [[t("a", "bold"), { comment: "c" }, t("b", "bold")], "**ab**[NOTE: check]"],
      [[t("the qu", "italic"), { comment: "c" }, t("ick brown", "italic")], "*the quick*[NOTE: check] *brown*"],
      [[t("x", "italic"), { comment: "c" }, t("y", "bold"), t("z and more")], "*x*<b>y</b>z[NOTE: check] and more"],
      [[t("f(", "code"), { comment: "c" }, t("x)", "code"), t(".")], "`f(x)`.[NOTE: check]"],
    ];
    for (const [runs, want] of cases) {
      const out = one(runs);
      expect(out).toBe(want);
      // What compile parses once it has stripped the marker.
      const plain = runs.filter((r): r is ImportTextRun => "text" in r);
      const sig = (rs: Run[]) => rs.flatMap((r) => ("br" in r ? [] : [...r.text].filter((c) => c.trim()).map((c) => `${c}:${r.bold ? "b" : ""}${r.italic ? "i" : ""}${r.code ? "c" : ""}`)));
      expect(sig(parseManuscript(stripPlaceholders(out)).blocks.flatMap((b) => ("runs" in b ? b.runs : [])))).toEqual(
        sig(plain.map((r) => ({ ...r }))),
      );
    }
    // `word~~x~~` (marker stripped): the `~~` no longer opens. Moved too.
    expect(one([t("a"), { comment: "c" }, t("b", "italic")])).toBe("a*b*[NOTE: check]");
    // Next to a space, or between plain runs, a marker stays put.
    expect(one([t("a ", "italic"), { comment: "c" }, t("b", "italic")])).toBe("*a* [NOTE: check]*b*");
    expect(one([t("a"), { comment: "c" }, t("b", "underline")])).toBe("a[NOTE: check]<u>b</u>");
  });

  it("escapes line-start syntax after a marker at the start of a line (compile strips it)", () => {
    expect(one([{ comment: "c" }, t("- Hello, she said.")])).toBe("[NOTE: check]\\- Hello, she said.");
    expect(one([{ comment: "c" }, t("1984. It was")])).toBe("[NOTE: check]1984\\. It was");
  });

  it("escapes a backslash before a reference (it would escape the bracket)", () => {
    expect(one([t("C:\\"), { note: "fn1" }])).toBe("C:\\\\[^1]");
  });
});

describe("formatting round-trips through compile's parser", () => {
  // Runs in canonical form (merged, no whitespace at a span's edge) come back
  // exactly; [runs, expected Markdown].
  const cases: [ImportTextRun[], string][] = [
    [[t("a "), t("b", "italic"), t(" c")], "a *b* c"],
    [[t("a "), t("b", "bold"), t(" c")], "a **b** c"],
    [[t("both", "bold", "italic")], "***both***"],
    [[t("x", "bold", "italic"), t(" y", "bold")], "***x* y**"],
    [[t("x", "bold", "italic"), t(" y", "italic")], "***x** y*"],
    [[t("gone", "strike")], "~~gone~~"],
    [[t("under", "underline")], "<u>under</u>"],
    [[t("f"), t("oo", "italic"), t("bar")], "f*oo*bar"],
    [[t("“"), t("Really?", "italic"), t("” she asked.")], "“*Really?*” she asked."],
    [[t("He was "), t("very", "bold", "italic"), t(" tired", "italic")], "He was ***very** tired*"],
    [[t("a"), t("b", "italic"), t("c", "bold")], "a*b*<b>c</b>"],
    [[t("call "), t("f(x)", "code"), t(" now")], "call `f(x)` now"],
    [[t("tick`s", "code")], "``tick`s``"],
    [[t("`x", "code")], "`` `x ``"],
    [[t("word"), t("\"quoted\"", "bold")], "word<b>\"quoted\"</b>"],
    [[t("x*", "italic")], "*x\\**"],
    [[t("5 * 3", "italic")], "*5 * 3*"],
    // The second `*` could close as well as open: it would end the bold.
    [[t("a", "bold", "italic"), t("!", "bold"), t("?b", "bold", "italic")], "***a*!<i>?b</i>**"],
  ];
  for (const [runs, want] of cases) {
    it(`${JSON.stringify(want)}`, () => {
      const out = md(runs);
      expect(out).toBe(want);
      expect(readBack(out)).toEqual(runs.map((r) => ({ ...r })));
    });
  }

  it("moves whitespace out of a span's edge (a closing ** can't follow a space)", () => {
    const out = md([t("bold ", "bold"), t("next")]);
    expect(out).toBe("**bold** next");
    expect(readBack(out)).toEqual([{ text: "bold", bold: true }, { text: " next" }]);
  });

  it("writes sup, sub and highlight as HTML Obsidian renders and compile reads as text", () => {
    const out = md([t("E=mc"), t("2", "sup"), t(" H"), t("2", "sub"), t("O "), t("marked", "highlight")]);
    expect(out).toBe("E=mc<sup>2</sup> H<sub>2</sub>O <mark>marked</mark>");
    expect(readBack(out)).toEqual([{ text: "E=mc2 H2O marked" }]);
  });

  it("writes links as [text](url), formatting inside, and compile flattens them to their text", () => {
    const out = md([t("see "), { text: "the ", href: "https://e.x/a_(b)" }, { text: "docs", href: "https://e.x/a_(b)", bold: true }]);
    expect(out).toBe("see [the **docs**](https://e.x/a_(b))");
    expect(readBack(out)).toEqual([{ text: "see the " }, { text: "docs", bold: true }]);
  });

  it("encodes what would end a link early, and uses <a> when the text has brackets", () => {
    expect(md([{ text: "x", href: "https://e.x/a b)" }])).toBe("[x](https://e.x/a%20b%29)");
    const out = md([{ text: "see [1]", href: "https://e.x" }]);
    expect(out).toBe('<a href="https://e.x">see [1]</a>');
    expect(readBack(out)).toEqual([{ text: "see [1]" }]);
  });

  it("Write styles the emphasis it writes", () => {
    const out = md([t("a "), t("b", "italic"), t(" "), t("c", "bold")]);
    const intents = buildSyntaxIntents(out, []);
    expect(intents.filter((i) => i.cls === "cm-md-em")).toHaveLength(1);
    expect(intents.filter((i) => i.cls === "cm-md-strong")).toHaveLength(1);
  });
});

describe("formatting survives any mix of runs (seeded fuzz)", () => {
  const FLAGS = ["bold", "italic", "strike", "underline", "code", "sup", "highlight"] as const;
  const WORDS = ["word", "f***", "x_y", "a*b", " ", "  ", "*", "_", "~", "==", "`", "[", "]", "(", ")", "#tag", "<i>", "\\", "&amp;", ".", "“", "1.", "-", "!", "é", "\u00a0"];
  // mulberry32: a seeded generator that stays exact in doubles.
  let seed = 20261223;
  const rand = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };

  /**
   * What compile should read back: code keeps only its code flag (compile
   * drops emphasis on code), and code that opens the line holding "``" is
   * written as text (its fence would open a code block there).
   */
  const wantRuns = (runs: ImportRun[]): TextRun[] => {
    const lead = runs.findIndex((r) => ("text" in r ? !!r.text.trim() : !("comment" in r)));
    return runs.flatMap((r, i): TextRun[] => {
      if (!("text" in r)) return [];
      const code = !!(r.code && r.text.trim()) && !(i === lead && r.text.includes("``"));
      return [code ? { text: r.text, code: true } : { ...r, code: false }];
    });
  };

  /** Per visible character: its text and the flags compile knows. */
  const signature = (runs: Run[]) => {
    const out: string[] = [];
    for (const r of runs) {
      if ("br" in r) continue;
      for (const ch of r.text) {
        if (/\s/.test(ch)) continue;
        const f = r.code ? "c" : `${r.bold ? "b" : ""}${r.italic ? "i" : ""}${r.strike ? "s" : ""}${r.underline ? "u" : ""}`;
        out.push(`${ch}:${f}`);
      }
    }
    return out;
  };

  for (let n = 0; n < 400; n++) {
    const runs: ImportTextRun[] = [];
    const count = 1 + rand(6);
    for (let k = 0; k < count; k++) {
      let text = "";
      for (let w = 0, words = 1 + rand(3); w < words; w++) text += WORDS[rand(WORDS.length)];
      const run: ImportTextRun = { text };
      for (const f of FLAGS) if (rand(4) === 0) run[f] = true;
      runs.push(run);
    }
    it(`case ${n}: ${JSON.stringify(runs.map((r) => r.text).join("|"))}`, () => {
      const out = md(runs);
      const blocks = parseManuscript(out).blocks;
      const got = blocks.flatMap((b) => ("runs" in b ? b.runs : []));
      expect(signature(got)).toEqual(signature(wantRuns(runs)));
      if (blocks.length) expect(blocks.every((b) => b.kind === "para" && !b.list)).toBe(true);
    });
  }

  // The same with links, footnote references and comments mixed in, read the
  // way compile reads a scene: markers stripped, links flattened, then parsed.
  const notes = new Map<string, ImportRun[][]>([["fn1", [[t("Note.")]]]]);
  const comments = new Map([["c", { text: "check" }]]);
  for (let n = 0; n < 300; n++) {
    const runs: ImportRun[] = [];
    const count = 1 + rand(7);
    for (let k = 0; k < count; k++) {
      const pick = rand(6);
      if (pick === 0) {
        runs.push({ note: "fn1" });
        continue;
      }
      if (pick === 1) {
        runs.push({ comment: "c" });
        continue;
      }
      let text = "";
      for (let w = 0, words = 1 + rand(3); w < words; w++) text += WORDS[rand(WORDS.length)];
      const run: ImportTextRun = { text };
      for (const f of FLAGS) if (rand(4) === 0) run[f] = true;
      if (rand(6) === 0) run.href = `https://e.x/${rand(3)}`;
      runs.push(run);
    }
    const mode = n % 2 ? "omit" : "notes";
    it(`with objects, case ${n} (${mode}): ${JSON.stringify(runs.map((r) => ("text" in r ? r.text : "note" in r ? "^" : "@")).join("|"))}`, () => {
      const out = render(docxRead([para(runs)], { notes, comments }), { comments: mode });
      const line = out.startsWith("[^1]:") ? "" : out.split("\n\n")[0];
      expect(line).not.toContain("\n");
      const blocks = parseManuscript(flattenLinkSyntax(stripPlaceholders(line))).blocks;
      if (blocks.length) expect(blocks.every((b) => b.kind === "para" && !b.list && !("level" in b))).toBe(true);
      const sig = signature(blocks.flatMap((b) => ("runs" in b ? b.runs : [])));
      // Footnote references stay in the text as `[^1]`: take them out.
      const got: string[] = [];
      for (let i = 0; i < sig.length; i++) {
        if (sig.slice(i, i + 4).join() === "[:,^:,1:,]:") i += 3;
        else got.push(sig[i]);
      }
      expect(got).toEqual(signature(wantRuns(runs)));
      // Write finds every comment marker the renderer wrote.
      if (mode === "notes") expect(findGaps(line)).toHaveLength(runs.filter((r) => "comment" in r).length);
    });
  }
});

describe("blocks", () => {
  it("separates paragraphs with a blank line and drops empty ones", () => {
    const read = docxRead([para("One."), para("   "), para(""), para("Two.")]);
    expect(render(read)).toBe("One.\n\nTwo.");
  });

  it("writes a manual line break as a trailing backslash compile reads as a break", () => {
    const out = md([t("Roses are red,"), { br: true }, t("- violets blue"), { br: true }, { br: true }, t("end")]);
    expect(out).toBe("Roses are red,\\\n\\- violets blue\\\n\\\nend");
    expect(parseManuscript(out).blocks).toEqual([
      { kind: "para", runs: [{ text: "Roses are red," }, { br: true }, { text: "- violets blue" }, { br: true }, { br: true }, { text: "end" }] },
    ]);
  });

  it("drops breaks at a paragraph's edges", () => {
    expect(md([{ br: true }, t("x"), { br: true }])).toBe("x");
  });

  it("keeps headings inside a scene at their level", () => {
    const out = render(docxRead([para("Letters", { level: 3 }), para("Dear Anna,")]));
    expect(out).toBe("### Letters\n\nDear Anna,");
    expect(render(docxRead([para("Ends in #", { level: 2 })]))).toBe("## Ends in \\#");
  });

  it("writes center and right alignment the way compile's aligned blocks read", () => {
    const out = render(docxRead([para([t("The "), t("End", "italic"), { br: true }, t("— Anna")], { align: "center" }), para("Left.", { align: "justify" })]));
    expect(out).toBe('<p align="center">The *End*<br>— Anna</p>\n\nLeft.');
    const [centered] = parseManuscript(out).blocks;
    expect(centered).toEqual({
      kind: "para",
      align: "center",
      runs: [{ text: "The " }, { text: "End", italic: true }, { br: true }, { text: "— Anna" }],
    });
  });

  it("writes lists tight, numbered in order, nested to the parent's content column", () => {
    const L = (text: string, depth: number, ordered: boolean) => para(text, { list: { depth, ordered } });
    const out = render(
      docxRead([L("one", 0, true), L("two", 0, true), L("sub a", 1, false), L("sub b", 1, false), L("three", 0, true), para(""), L("four", 0, true), para("After.")]),
    );
    expect(out).toBe("1. one\n2. two\n   - sub a\n   - sub b\n3. three\n4. four\n\nAfter.");
    const lists = parseManuscript(out).blocks.filter((b) => b.kind === "para" && b.list);
    expect(lists.map((b) => (b.kind === "para" ? b.list : null))).toEqual([
      { depth: 0, marker: "1." },
      { depth: 0, marker: "2." },
      { depth: 1, marker: "•" },
      { depth: 1, marker: "•" },
      { depth: 0, marker: "3." },
      { depth: 0, marker: "4." },
    ]);
  });

  it("indents a list item's broken lines under its text", () => {
    const out = render(docxRead([para([t("first"), { br: true }, t("- second line")], { list: { depth: 0, ordered: false } })]));
    expect(out).toBe("- first\\\n  \\- second line");
    expect(parseManuscript(out).blocks).toEqual([
      { kind: "para", runs: [{ text: "first" }, { br: true }, { text: "- second line" }], list: { depth: 0, marker: "•" } },
    ]);
  });

  it("keeps consecutive quote paragraphs in one block quote", () => {
    const Q = (text: string) => para(text, { role: "quote" });
    const out = render(docxRead([Q("To be,"), Q("or not."), para("Prose.")]));
    expect(out).toBe("> To be,\n>\n> or not.\n\nProse.");
    expect(parseManuscript(out).blocks).toEqual([
      { kind: "para", runs: [{ text: "To be," }], quote: true },
      { kind: "para", runs: [{ text: "or not." }], quote: true },
      { kind: "para", runs: [{ text: "Prose." }] },
    ]);
  });

  it("writes a table as a pipe table, pipes in cells escaped", () => {
    const table = para([], {
      kind: "table",
      rows: [
        [[t("Name")], [t("Note")]],
        [[t("Anna")], [t("a|b"), { br: true }, t("two")]],
        [[t("Ben")]],
      ],
    });
    expect(render(docxRead([table]))).toBe("| Name | Note |\n| --- | --- |\n| Anna | a\\|b<br>two |\n| Ben | |");
  });

  it("embeds images with the caller's link, and skips one that wasn't kept", () => {
    const read = docxRead([para([{ image: "media/a.png" }], { kind: "image" }), para([t("Before "), { image: "media/b.emf" }, t("after.")])], {
      images: new Map([["media/a.png", image("a.png")]]),
    });
    expect(render(read)).toBe("![[Images/media/a.png.png]]\n\nBefore after.");
  });

  it("writes a break paragraph inside a body as * * *", () => {
    const read = docxRead([para("One."), para([], { kind: "rule", rule: "border", empty: true }), para("Two."), para("#"), para("Three."), para("***"), para("Four.")]);
    expect(render(read)).toBe("One.\n\n* * *\n\nTwo.\n\n* * *\n\nThree.\n\n* * *\n\nFour.");
  });

  it("keeps a footnote or comment on a break line, after the break", () => {
    const notes = new Map<string, ImportRun[][]>([["fn1", [[t("Cut here?")]]]]);
    const read = docxRead([para("One."), para([t("* * *"), { note: "fn1" }]), para("Two.")], { notes });
    expect(render(read)).toBe("One.\n\n* * *\n\n[^1]\n\nTwo.\n\n[^1]: Cut here?");
  });

  it("takes the splitter's break rule when given (oOo, ❦)", () => {
    const read = docxRead([para("One."), para("oOo"), para("Two."), para("❦")]);
    expect(render(read)).toBe("One.\n\noOo\n\nTwo.\n\n❦");
    const isBreak = (p: SourcePara) => defaultIsBreak(p) || ["oOo", "❦"].includes(p.runs.map((r) => ("text" in r ? r.text : "")).join(""));
    expect(render(read, { isBreak })).toBe("One.\n\n* * *\n\nTwo.\n\n* * *");
  });
});

describe("footnotes and endnotes", () => {
  const notes = new Map<string, ImportRun[][]>([
    ["fn1", [[t("First "), t("note", "italic"), t(".")]]],
    ["en2", [[t("Second, para one.")], [t("Para two.")]]],
    ["fn3", [[t("Third, with its own "), { note: "fn4" }, t(" note.")]]],
    ["fn4", [[t("Nested.")]]],
  ]);

  it("numbers per scene in order of first reference, definitions at the end", () => {
    const read = docxRead([para([t("A"), { note: "en2" }, t(" b"), { note: "fn1" }, t(".")]), para([t("Again"), { note: "en2" }])], { notes });
    expect(render(read)).toBe(
      "A[^1] b[^2].\n\nAgain[^1]\n\n[^1]: Second, para one.\n\n    Para two.\n\n[^2]: First *note*.",
    );
  });

  it("restarts at 1 in the next scene", () => {
    const read = docxRead([para([t("x"), { note: "fn1" }]), para([t("y"), { note: "en2" }])], { notes });
    const first = renderScene(read, [0], OPTS).markdown;
    const second = renderScene(read, [1], OPTS).markdown;
    expect(first).toContain("[^1]: First");
    expect(second).toBe("y[^1]\n\n[^1]: Second, para one.\n\n    Para two.");
    expectNoProseDropped(read, planOf([chapter("C", 0, [scene([0]), scene([1])])]), OPTS);
  });

  it("defines a note referenced from inside another note", () => {
    const read = docxRead([para([t("x"), { note: "fn3" }])], { notes });
    expect(render(read)).toBe("x[^1]\n\n[^1]: Third, with its own [^2] note.\n\n[^2]: Nested.");
  });

  it("closes emphasis around a reference", () => {
    const read = docxRead([para([t("said", "italic"), { note: "fn1" }, t(" it", "italic")])], { notes });
    expect(render(read).split("\n")[0]).toBe("*said*[^1] *it*");
  });

  it("skips a reference to a note the reader didn't find", () => {
    expect(render(docxRead([para([t("x"), { note: "missing" }, t(".")])], { notes }))).toBe("x.");
  });
});

describe("comments as to-do markers (decision 3)", () => {
  const comments = new Map([
    ["1", { author: "Jane Roe", text: "Check the [date] here." }],
    ["2", { text: "  multi\nline   comment " }],
    ["3", { author: "X", text: "   " }],
  ]);
  const read = docxRead([para([t("The "), { comment: "1" }, t("tide", "bold"), t(" turned"), { comment: "2" }, t("."), { comment: "3" }])], { comments });

  it("writes [NOTE: …] at the anchor, brackets made safe, author after a dash", () => {
    expect(render(read)).toBe("The [NOTE: Check the (date) here. — Jane Roe]**tide** turned[NOTE: multi line comment].");
  });

  it("is a marker the real scanner finds: Revise → Todos lists it, compile strips it whole", () => {
    const out = render(read);
    const gaps = findGaps(out);
    expect(gaps.map((g) => [g.kind, g.token])).toEqual([
      ["note", "[NOTE: Check the (date) here. — Jane Roe]"],
      ["note", "[NOTE: multi line comment]"],
    ]);
    // A vault that hid the NOTE marker still matches (and strips) it.
    const hidden = markerSet({ hidden: ["note"] });
    expect(scanPlaceholders(out, hidden)).toHaveLength(2);
    expect(stripPlaceholders(out, hidden)).toBe("The **tide** turned.");
    expect(parseManuscript(stripPlaceholders(out)).blocks).toEqual([
      { kind: "para", runs: [{ text: "The " }, { text: "tide", bold: true }, { text: " turned." }] },
    ]);
  });

  it("is styled as a NOTE marker in Write, with the bold beside it intact", () => {
    const intents = buildSyntaxIntents(render(read), []);
    expect(intents.filter((i) => i.cls === "cm-ph-note")).toHaveLength(2);
    expect(intents.filter((i) => i.cls === "cm-md-strong")).toHaveLength(1);
  });

  it("leaves comments out and counts them when asked", () => {
    const r = renderScene(read, [0], { ...OPTS, comments: "omit" });
    expect(r).toEqual({ markdown: "The **tide** turned.", omittedComments: 2 });
    render(read, { comments: "omit" });
  });

  it("keeps a comment on an otherwise empty paragraph", () => {
    const r = docxRead([para([{ comment: "1" }], { empty: true })], { comments });
    expect(render(r)).toBe("[NOTE: Check the (date) here. — Jane Roe]");
  });
});

describe("Markdown sources are sliced, never re-serialized", () => {
  it("returns the exact source slice, edge blank lines trimmed", () => {
    const source = "# Chapter 1\n\n\nShe *didn't* look back\\*.\n\n> A quote  \n> two\n\n- list\n\n\n";
    const read = mdRead(source);
    const out = renderScene(read, [1, 2, 3], OPTS).markdown;
    expect(out).toBe("She *didn't* look back\\*.\n\n> A quote  \n> two\n\n- list");
    expect(source.includes(out)).toBe(true);
    expectNoProseDropped(read, planOf([chapter("Chapter 1", 0, [scene([1, 2, 3], "Chapter 1")])]), OPTS);
  });

  it("keeps CRLF line endings", () => {
    const source = "One line.\r\nSecond line.\r\n\r\nNext para.\r\n";
    const read = mdRead(source);
    const out = renderScene(read, [0, 1], OPTS).markdown;
    expect(out).toBe("One line.\r\nSecond line.\r\n\r\nNext para.");
  });

  it("turns a break line inside the body into * * *, and only that", () => {
    const source = "Para one.\n\n#\n\nPara two.\n\n  ***  \n\nPara three.";
    const read = mdRead(source);
    expect(renderScene(read, [0, 1, 2, 3, 4], OPTS).markdown).toBe("Para one.\n\n* * *\n\nPara two.\n\n* * *\n\nPara three.");
    expectNoProseDropped(read, onePlan(read), OPTS);
  });

  it("joins non-adjacent paragraphs with a blank line, leaving out what's between", () => {
    const read = mdRead("A.\n\n## Scene heading\n\nB.");
    expect(renderScene(read, [0, 2], OPTS).markdown).toBe("A.\n\nB.");
  });

  it("replaces decoded data-URI images with embeds and drops their base64", () => {
    const source =
      "Before ![a cat](data:image/png;base64,AAAA) after.\n\n![][image1]\n\nText.\n\n[image1]: <data:image/png;base64,BBBB>";
    const read = mdRead(source);
    const out = renderScene(read, [0, 1, 2, 3], OPTS).markdown;
    expect(out).toBe("Before ![[Images/data@7.png]] after.\n\n![[Images/ref:image1.png]]\n\nText.");
    expect(out).not.toContain("base64");
    expectNoProseDropped(read, onePlan(read), OPTS);
  });

  it("gives each image its own embed when an image beside it couldn't be decoded (real reader)", () => {
    const source =
      "A ![bad](data:image/x-emf;base64,AAAA) B ![good](data:image/png;base64,AAAA) C.\n\n" +
      "![r][def1] and ![s][def2]\n\n" +
      "[def1]: <data:image/x-wmf;base64,AAAA>\n[def2]: <data:image/png;base64,AAAA>\n";
    const read = readMarkdown(source);
    expect([...read.images.keys()].sort()).toEqual(["data@41", "ref:def2"]);
    expect(renderScene(read, [0], OPTS).markdown).toBe("A  B ![[Images/data@41.png]] C.");
    expect(renderScene(read, [1], OPTS).markdown).toBe(" and ![[Images/ref:def2.png]]");
  });

  it("leaves an ordinary image reference alone", () => {
    const read = mdRead("See ![map](map.png) and ![[local.png]].");
    expect(renderScene(read, [0], OPTS).markdown).toBe("See ![map](map.png) and ![[local.png]].");
  });
});

describe("the never-drops-prose check catches a renderer that loses text", () => {
  it("fails when a paragraph is missing from every scene and every title", () => {
    const read = docxRead([para("Kept."), para("Orphan prose that no scene holds.")]);
    const plan = planOf([chapter("C", 0, [scene([0])])]);
    // The orphan lands in Import notes ("Not placed in a scene"), so it balances…
    expectNoProseDropped(read, plan, OPTS);
    // …and it is not counted as a title.
    expect(renderScene(read, [0], OPTS).markdown).toBe("Kept.");
  });
});
