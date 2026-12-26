/**
 * Footnotes and MultiMarkdown metadata in a Markdown manuscript, through the
 * real reader, splitter and renderer. Shapes: Scrivener's MultiMarkdown
 * compile and pandoc (definitions at the end of the file), one file per
 * chapter joined together (labels repeat), notes kept under their paragraph.
 */
import { describe, expect, it } from "vitest";
import { readMarkdown } from "../src/import/md-read";
import { detectRules, isBreakPara, splitPlan } from "../src/import/split";
import { allScenes, renderImportNotes, renderScene } from "../src/import/to-markdown";
import type { ImportPlan, ReadResult, SplitEdits, SplitRules } from "../src/import/types";
import { countWords } from "../src/lib/wordcount";
import { expectNoProseDropped } from "./helpers/import-invariant";
import { docxRead, para, t } from "./helpers/import-read";

const slices = (r: ReadResult) => r.paras.map((p) => r.source!.slice(p.src![0], p.src![1]));

function run(md: string, rules: Partial<SplitRules> = {}, edits: SplitEdits = {}, form: "novel" | "serial" = "novel") {
  const read = readMarkdown(md);
  const plan = splitPlan(read, { ...detectRules(read, form), ...rules }, edits);
  const opts = { comments: "notes" as const, imageLink: (k: string) => `Images/${read.images.get(k)?.name}`, isBreak: isBreakPara };
  expectNoProseDropped(read, plan, opts);
  const scenes = Object.fromEntries(allScenes(plan).map((s) => [s.title, renderScene(read, s.body, opts).markdown]));
  const notes = renderImportNotes(read, plan, { sourceName: "x.md", at: "2026-12-25T10:00" }, opts);
  return { read, plan, scenes, notes: notes.slice(notes.indexOf("\n## ", notes.indexOf("## Counts")) + 1) };
}

const titles = (p: ImportPlan) => p.chapters.map((c) => c.title);

describe("Markdown footnotes: definitions at the end of the file", () => {
  const md = [
    "# One", "", "The bell rang.[^fn1]", "", "* * *", "", "It rang again.", "",
    "# Two", "", "Nobody came.[^fn2] Nobody would.[^fn1]", "",
    "[^fn1]: Once for the tide.", "", "[^fn2]: See the *harbor* book.", "",
  ].join("\n");

  it("each scene gets the text of the footnotes it uses, and only those", () => {
    expect(run(md).scenes).toEqual({
      "One – 1": "The bell rang.[^fn1]\n\n[^fn1]: Once for the tide.",
      "One – 2": "It rang again.",
      Two: "Nobody came.[^fn2] Nobody would.[^fn1]\n\n[^fn2]: See the *harbor* book.\n\n[^fn1]: Once for the tide.",
    });
  });

  it("the definitions leave the prose; references become note runs", () => {
    const { read } = run(md);
    expect(slices(read)).not.toContain("[^fn1]: Once for the tide.");
    expect([...read.noteSource!.values()].map((n) => n.label)).toEqual(["fn1", "fn2"]);
    const [k1, k2] = [...read.notes.keys()];
    expect(read.notes.get(k2)).toEqual([[{ text: "See the " }, { text: "harbor", italic: true }, { text: " book." }]]);
    expect(read.paras[1].runs).toEqual([{ text: "The bell rang." }, { note: k1 }]);
  });

  it("the preview counts a scene's footnotes like the note it writes", () => {
    const { plan, scenes } = run(md);
    for (const s of allScenes(plan)) expect(s.words, s.title).toBe(countWords(scenes[s.title], { stripFrontmatter: false }));
    expect(allScenes(plan)[0].firstLine).toBe("The bell rang.");
  });

  it("a rule above the notes leaves no scene of its own", () => {
    const { plan } = run("# One\n\nText.\n\n# Two\n\nEnd.[^1]\n\n---\n\n[^1]: Note.\n");
    expect(allScenes(plan).map((s) => s.title)).toEqual(["One", "Two"]);
  });

  it("CRLF sources, labels in another case, and a reference inside a table", () => {
    const { scenes } = run("# One\r\n\r\nText.[^Note A]\r\n\r\n| a | b[^t] |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\n# Two\r\n\r\nMore.\r\n\r\n[^note a]: First.\r\n[^t]: Second.\r\n");
    expect(scenes.One).toBe("Text.[^Note A]\r\n\r\n| a | b[^t] |\r\n|---|---|\r\n| 1 | 2 |\n\n[^note a]: First.\n\n[^t]: Second.");
    expect(scenes.Two).toBe("More.");
  });
});

describe("Markdown footnotes: which text belongs to a definition", () => {
  const defsOf = (md: string) => {
    const read = readMarkdown(md);
    return [...read.noteSource!.values()].map((n) => md.slice(...n.src));
  };

  it("lines right below it, and indented paragraphs after a blank line", () => {
    const note = "[^1]: Line one\nline two.\n\n    Second paragraph\n    goes on.";
    const md = `Text.[^1]\n\nMore.\n\n${note}\n\nProse again.\n`;
    expect(defsOf(md)).toEqual([note]);
    const read = readMarkdown(md);
    expect([...read.notes.values()][0].map((p) => p.map((r) => ("text" in r ? r.text : "")).join(""))).toEqual([
      "Line one line two.",
      "Second paragraph goes on.",
    ]);
    expect(slices(read)).toEqual(["Text.[^1]", "More.", "Prose again."]);
  });

  it("not a heading, a scene break, a list or a chapter line right below it", () => {
    for (const next of ["# Two", "***", "#", "- item", "> quote", "Chapter 2", "oOo"]) {
      expect(defsOf(`Text.[^1]\n\n[^1]: Note.\n${next}\n\nMore.\n`), next).toEqual(["[^1]: Note."]);
    }
  });

  it("not the next paragraph, in a file that indents its paragraphs", () => {
    const md = "# One\n\n\tFirst.[^1]\n\n[^1]: Note.\n\n\tSecond.\n\n\tThird.\n\n# Two\n\n\tEnd.\n";
    expect(defsOf(md)).toEqual(["[^1]: Note."]);
    expect(run(md).scenes.One).toBe("\tFirst.[^1]\n\n[^1]: Note.\n\n\tSecond.\n\n\tThird.");
  });

  it("not the next line, in a file with one paragraph per line", () => {
    const lines = Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1} is on its own line.`);
    const md = ["Opening line.[^1]", "[^1]: Note.", ...lines].join("\n");
    expect(defsOf(md)).toEqual(["[^1]: Note."]);
  });

  it("nothing in code is a footnote", () => {
    const md = "Text `[^1]` here.\n\n```\n[^1]: not a note\n```\n\n[^2]: Unused.\n";
    const read = readMarkdown(md);
    expect(read.notes.size).toBe(0);
    expect(slices(read)).toEqual(["Text `[^1]` here.", "```\n[^1]: not a note\n```", "[^2]: Unused."]);
    // Not even when the label has a definition: that scene doesn't use it.
    const { scenes } = run("# One\n\nType `[^1]` for a note.\n\n# Two\n\nLike this.[^1]\n\n[^1]: Note.\n");
    expect(scenes.One).toBe("Type `[^1]` for a note.");
  });
});

describe("Markdown footnotes: nothing goes missing", () => {
  it("a definition nothing refers to stays where it is; a reference with no definition stays text", () => {
    const { read, scenes } = run("# One\n\nText.[^9]\n\n[^1]: Never used.\n\nMore.\n\n# Two\n\nEnd.\n");
    expect(read.notes.size).toBe(0);
    expect(scenes.One).toBe("Text.[^9]\n\n[^1]: Never used.\n\nMore.");
  });

  it("footnotes that refer to footnotes come along; two that only refer to each other stay in the prose", () => {
    const { scenes } = run("# One\n\nText.[^a]\n\n# Two\n\nMore.\n\n[^a]: See.[^b]\n\n[^b]: Deeper.\n\n[^c]: Loop.[^d]\n\n[^d]: Back.[^c]\n");
    expect(scenes.One).toBe("Text.[^a]\n\n[^a]: See.[^b]\n\n[^b]: Deeper.");
    expect(scenes.Two).toBe("More.\n\n[^c]: Loop.[^d]\n\n[^d]: Back.[^c]");
  });

  it("a definition that refers to itself stays in the prose", () => {
    expect(run("# One\n\nText.\n\n[^a]: See.[^a]\n\n# Two\n\nEnd.\n").scenes.One).toBe("Text.\n\n[^a]: See.[^a]");
  });

  it("a footnote on a chapter title goes to Import notes; the title is clean", () => {
    const { plan, scenes, notes } = run("# Salt[^salt]\n\nText.\n\n# Two\n\nMore.\n\n[^salt]: From the Latin.\n");
    expect(titles(plan)).toEqual(["Salt", "Two"]);
    expect(scenes.Salt).toBe("Text.");
    expect(notes).toContain("### Salt[^salt]\n\n[^salt]: From the Latin.");
  });

  it("skipped back matter takes its footnotes to Import notes, each once", () => {
    const { notes } = run("# One\n\nText.[^1]\n\n# Two\n\nMore.\n\n# Acknowledgments\n\nThanks.[^1] Again.[^2] Again.[^1]\n\n[^1]: Shared.\n\n[^2]: Only here.\n");
    expect(notes).toContain("Thanks.[^1] Again.[^2] Again.[^1]\n\n[^1]: Shared.\n\n[^2]: Only here.");
    expect(notes.match(/Shared\./g)).toHaveLength(1);
  });

  it("two skipped sections that share a footnote don't repeat it, wherever its text sits", () => {
    const { notes } = run("Copyright 2026 Jane Roe.[^1]\n\n# One\n\nText.\n\n# Two\n\nMore.\n\n# Acknowledgments\n\nThanks.[^1]\n\n[^1]: Shared.\n\nGoodbye.\n");
    expect(notes.match(/Shared\./g)).toHaveLength(1);
    expect(notes).toContain("Thanks.[^1]\n\nGoodbye.");
  });

  it("an image inside a footnote is embedded, never written as base64", () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
    const { scenes } = run(`# One\n\nText.[^1]\n\n# Two\n\nMore.\n\n[^1]: Map: ![][image1]\n\n[image1]: <data:image/png;base64,${png}>\n`);
    expect(scenes.One).toBe("Text.[^1]\n\n[^1]: Map: ![[Images/image1.png]]");
    expect(scenes.Two).toBe("More.");
  });

  it("a page break before a definition falls before the next paragraph instead", () => {
    const read = readMarkdown("Text.[^1]\n\n\\newpage\n\n[^1]: Note.\n\nNext page.\n");
    expect(read.paras.map((p) => p.breakBefore)).toEqual([undefined, "page"]);
  });
});

describe("Markdown footnotes: definitions between the paragraphs", () => {
  it("one its own scene uses stays put, byte for byte", () => {
    const body = "Text.[^1]\n[^1]: Right below.\n\nMore.[^2]\n\n[^2]: After a gap.\n\n\nLast.";
    expect(run(`# One\n\n${body}\n\n# Two\n\nEnd.\n`).scenes.One).toBe(body);
  });

  it("another scene's is cut without joining or spreading the paragraphs around it", () => {
    const { scenes } = run("# One\n\nA.[^1]\n\n***\n\nB.\n[^1]: Tight.\n\nC.\n\n# Two\n\nD.[^2]\n\n***\n\nE.\n\n[^2]: Loose.\n\nF.\n");
    expect(scenes).toEqual({
      "One – 1": "A.[^1]\n\n[^1]: Tight.",
      "One – 2": "B.\n\nC.",
      "Two – 1": "D.[^2]\n\n[^2]: Loose.",
      "Two – 2": "E.\n\nF.",
    });
  });

  it("labels that restart in every chapter keep each chapter's own text", () => {
    const { scenes } = run("# One\n\nA.[^1]\n\n[^1]: Chapter one's.\n\nStill one.[^1]\n\n# Two\n\nB.[^1]\n\n***\n\nC.[^2]\n\n[^1]: Chapter two's.\n\n[^2]: Second.\n");
    expect(scenes).toEqual({
      One: "A.[^1]\n\n[^1]: Chapter one's.\n\nStill one.[^1]",
      "Two – 1": "B.[^1]\n\n[^1]: Chapter two's.",
      "Two – 2": "C.[^2]\n\n[^2]: Second.",
    });
  });
});

describe("a chapter line with a long footnote is still a chapter line", () => {
  const long = "A note that is a good deal longer than the ten words a chapter line may have.";
  const prose = "The harbor lay quiet under the rain. ".repeat(20).trim();
  it("Markdown", () => {
    const { plan } = run(`Chapter One: Salt[^1]\n\n${prose}\n\nChapter Two: Rain\n\n${prose}\n\n[^1]: ${long}\n`);
    expect(titles(plan)).toEqual(["Chapter One: Salt", "Chapter Two: Rain"]);
  });
  it("Word", () => {
    const read = docxRead(
      [para([t("Chapter One: Salt"), { note: "fn1" }]), para(prose), para("Chapter Two: Rain"), para(prose)],
      { notes: new Map([["fn1", [[t(long)]]]]) },
    );
    expect(titles(splitPlan(read, detectRules(read, "novel")))).toEqual(["Chapter One: Salt", "Chapter Two: Rain"]);
  });
});

describe("Markdown footnotes: any arrangement", () => {
  /** Small seeded generator: the same books every run. */
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  it("no word is lost or doubled, and every reference in the prose keeps its text (2,000 books)", () => {
    let checked = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const rnd = random(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
      const labels = ["1", "2", "fn3", "Long Label"].slice(0, 1 + Math.floor(rnd() * 4));
      const out: string[] = [];
      let n = 0;
      const ref = () => (rnd() < 0.5 ? `[^${pick(labels)}]` : "");
      const def = () => `[^${pick(labels)}]: note${++n}${ref()}${rnd() < 0.2 ? `\n\n    more${n}` : ""}`;
      for (let c = 1; c <= 3; c++) {
        out.push(`# Title${c}${rnd() < 0.2 ? ref() : ""}`);
        const blocks = 1 + Math.floor(rnd() * 6);
        for (let b = 0; b < blocks; b++) {
          const x = rnd();
          out.push(x < 0.2 ? "***" : x < 0.45 ? def() : `word${++n}${ref()} end${ref()}`);
        }
      }
      while (rnd() < 0.5) out.push(def());
      const md = out.map((b) => b + (rnd() < 0.15 && !b.startsWith("#") ? "\n" : "\n\n")).join("");
      const { read, scenes } = run(md, rnd() < 0.3 ? { splitScenes: false } : {});
      for (const [title, text] of Object.entries(scenes)) {
        const defined = [...text.matchAll(/^ {0,3}\[\^([^\]]+)\]:/gm)].map((m) => m[1]);
        // The generator's prose lines; an unused definition may point at another unused one elsewhere.
        for (const line of text.split("\n").filter((l) => l.startsWith("word"))) {
          for (const m of line.matchAll(/\[\^([^\]]+)\]/g)) {
            if (![...read.noteSource!.values()].some((s) => s.label === m[1])) continue;
            checked++;
            expect(defined, `seed ${seed}, ${title}: ${m[0]}\n${md}`).toContain(m[1]);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
});

describe("MultiMarkdown metadata (`Title:` / `Author:` lines with no ---)", () => {
  const body = "# Part One\n\n## Low Water\n\nText.\n\n## The Weighing\n\nMore.\n\n# Part Two\n\n## High Water\n\nEnd.\n";

  it("names the book and becomes a skipped title page, kept in Import notes", () => {
    const head = "Title: The Salt Ledger  \nAuthor: Jane Roe  \nBase Header Level: 2  ";
    const { read, plan, notes } = run(`${head}\n\n${body}`);
    expect(read.meta).toEqual({ title: "The Salt Ledger", creator: "Jane Roe" });
    expect(plan.suggestedTitle).toBe("The Salt Ledger");
    expect(plan.opening).toEqual([]);
    expect(plan.segments.map((s) => [s.kind, s.action])).toEqual([["title-page", "skip"]]);
    expect(notes).toContain(head.trimEnd());
    expect(titles(plan)).toEqual(["Low Water", "The Weighing", "High Water"]);
  });

  it("a dedication after it is a section of its own, still kept", () => {
    const { plan, scenes } = run(`Title: Salt\nAuthor: Jane Roe\n\nFor my mother, who read every draft of this.\n\n${body}`);
    expect(plan.segments.map((s) => [s.kind, s.action])).toEqual([["title-page", "skip"], ["other", "keep"]]);
    expect(scenes.Opening).toBe("For my mother, who read every draft of this.");
  });

  it("CRLF, a BOM, an indented continuation, an empty title, an author alone", () => {
    expect(readMarkdown("\ufeffTitle: The Salt\r\n    Ledger\r\nAuthor: Jane Roe\r\n\r\nText.").meta).toEqual({ title: "The Salt Ledger", creator: "Jane Roe" });
    expect(readMarkdown("Title:\nAuthor: Jane Roe\n\nText.").meta).toEqual({ creator: "Jane Roe" });
    const alone = run(`Author: Jane Roe\n\n${body}`);
    expect(alone.plan.segments.map((s) => [s.kind, s.action])).toEqual([["title-page", "skip"]]);
    expect(alone.plan.suggestedTitle).not.toContain("Author");
  });

  it("works in a book with no chapters to find", () => {
    const { plan } = run("Title: Salt\nAuthor: Jane Roe\n\nOnly prose here.\n\nAnd some more.\n");
    expect(plan.suggestedTitle).toBe("Salt");
    expect(plan.segments.map((s) => s.kind)).toEqual(["title-page"]);
    expect(allScenes(plan)).toHaveLength(1);
  });

  it("prose that opens with a colon is prose", () => {
    for (const first of [
      "Note: this is how it began.",
      "Warning: contains spoilers.\nShe ran.",
      "Title: a word she never used.\nShe ran, and the harbor ran with her.",
      "Chapter 1: Arrival\nAuthor: nobody knew.",
    ]) {
      const read = readMarkdown(`${first}\n\nMore prose.\n`);
      expect(read.meta, first).toEqual({});
      expect(read.paras.every((p) => p.role === null), first).toBe(true);
    }
  });

  it("only at the very top, and never beside YAML front matter", () => {
    expect(readMarkdown("\nTitle: Salt\n\nText.").meta).toEqual({});
    const yaml = readMarkdown("---\ntitle: Salt\n---\nAuthor: Jane Roe\n\nText.");
    expect(yaml.meta).toEqual({ title: "Salt" });
    expect(slices(yaml)).toEqual(["Author: Jane Roe", "Text."]);
  });
});
