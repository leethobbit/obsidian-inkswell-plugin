/**
 * The `line-paragraphs` step (#104): prose typed with one Enter between
 * paragraphs compiles to separate paragraphs, and everything that depends on
 * its lines staying together still does.
 */
import { describe, expect, it } from "vitest";
import { assembleManuscript } from "../src/compile/assemble";
import { resolveCompileValue, turnOnSceneStep } from "../src/compile/config";
import { Block, parseManuscript } from "../src/compile/docx/blocks";
import {
  countLines,
  isLinePerParagraph,
  paragraphsRunTogether,
  separateLines,
} from "../src/compile/line-paragraphs";
import { paragraphsLostToJoining, preflight } from "../src/compile/preflight";
import { BUILTIN_STEPS, LINE_PARAGRAPHS_STEP } from "../src/compile/steps";
import { CompileConfig, DEFAULT_COMPILE_CONFIG } from "../src/compile/types";

const lines = (...l: string[]) => l.join("\n");
const text = (b: Block) => ("runs" in b ? b.runs.map((r) => ("br" in r ? "⏎" : r.text)).join("") : `<${b.kind}>`);

const withStep = (): CompileConfig => {
  const config = resolveCompileValue(undefined, "docx");
  turnOnSceneStep(config, LINE_PARAGRAPHS_STEP);
  return config;
};
const compile = (contents: string, config: CompileConfig) =>
  parseManuscript(assembleManuscript([{ title: "A", indent: 0, contents }], config)).blocks.map(text);

/** The scene in the #104 screenshot, shortened. */
const SCENE = lines(
  "“Next thing to do is figure out where to put the book,” she said.",
  "“Would it survive in the toilet tank?” he asked.",
  "She sighed. “It’s proof against almost everything, including water.”",
  "She blinked. “I’ve never heard of that.”"
);

describe("line-paragraphs: Word output", () => {
  it("runs the scene together without the step, and keeps every paragraph with it", () => {
    expect(compile(SCENE, resolveCompileValue(undefined, "docx"))).toHaveLength(1);
    expect(compile(SCENE, withStep())).toEqual(SCENE.split("\n"));
  });

  it("is off by default", () => {
    expect(DEFAULT_COMPILE_CONFIG.sceneSteps.map((s) => s.id)).not.toContain(LINE_PARAGRAPHS_STEP);
  });

  it("changes nothing in a scene that already has its blank lines", () => {
    const spaced = SCENE.split("\n").join("\n\n");
    expect(separateLines(spaced)).toBe(spaced);
  });
});

describe("separateLines", () => {
  it("sets scene breaks and headings apart from the text around them", () => {
    expect(separateLines(lines("One.", "***", "Two.", "---", "Three.", "# Four", "Five."))).toBe(
      ["One.", "***", "Two.", "---", "Three.", "# Four", "Five."].join("\n\n")
    );
    expect(separateLines(lines("One.", "* * *", "Two.", "- - -", "Three."))).toBe(
      ["One.", "* * *", "Two.", "- - -", "Three."].join("\n\n")
    );
  });

  it("drops a paragraph's indentation, which would make it a code block", () => {
    expect(separateLines("\tOne.\n\tTwo.\n    Three.")).toBe("One.\n\nTwo.\n\nThree.");
    expect(separateLines("One.\n\t* * *\n\tTwo.")).toBe("One.\n\n* * *\n\nTwo.");
  });

  it("keeps the full-width space that opens a Chinese or Japanese paragraph", () => {
    expect(separateLines("　「行こう」\n　彼は言った。")).toBe("　「行こう」\n\n　彼は言った。");
  });

  it("keeps a list tight, with its nesting and its continuation lines", () => {
    const list = lines("- one", "  - nested", "  carried on", "- two");
    expect(separateLines(list)).toBe(list);
    expect(separateLines(lines("Pack:", list, "She left."))).toBe(lines("Pack:", "", list, "", "She left."));
  });

  it("separates footnotes from each other and from a list, and keeps their indented lines", () => {
    expect(separateLines(lines("[^1]: One.", "    More.", "[^2]: Two.", "- item"))).toBe(
      lines("[^1]: One.", "    More.", "", "[^2]: Two.", "", "- item")
    );
  });

  it("keeps tables, code blocks, aligned blocks and comments as typed", () => {
    for (const block of [
      lines("| a | b |", "|---|---|", "| 1 | 2 |"),
      lines("a | b", "--- | ---", "1 | 2"),
      lines("```", "\tcode", "", "more", "```"),
      lines('<p align="right">June 3<br>', "London</p>"),
      lines("<center>", "THE END", "</center>"),
      lines("%% a note", "over two lines %%"),
      lines("Some text %% a note", "over two lines %% and on."),
      lines("<!-- hidden", "still hidden -->"),
    ]) {
      expect(separateLines(block)).toBe(block);
      expect(separateLines(lines("Before.", block, "After."))).toBe(lines("Before.", "", block, "", "After."));
    }
  });

  it("doesn't take a code fence that never closes for a code block", () => {
    expect(separateLines("One.\n```\nTwo.\nThree.")).toBe("One.\n\n```\n\nTwo.\n\nThree.");
  });

  it("gives each line of a quoted letter its own paragraph, inside the quote", () => {
    expect(separateLines(lines("She read:", "> Dear John,", "> I'm leaving.", ">> Good.", "He sat down."))).toBe(
      lines("She read:", "", "> Dear John,", ">", "> I'm leaving.", ">", "> > Good.", "", "He sat down.")
    );
  });

  it("keeps lines the writer broke on purpose, but not ones that only end in spaces", () => {
    expect(separateLines("Roses are red\\\nViolets are blue\nShe laughed.")).toBe(
      "Roses are red\\\nViolets are blue\n\nShe laughed."
    );
    expect(separateLines("One<br>\ntwo\nThree.")).toBe("One<br>\ntwo\n\nThree.");
    expect(separateLines("It was late.  \nHe left.")).toBe("It was late.  \n\nHe left.");
  });

  it("reads Windows line endings", () => {
    expect(separateLines("One.\r\nTwo.\r\n")).toBe("One.\n\nTwo.\n");
  });

  it("leaves frontmatter alone when the strip step is off", () => {
    const step = BUILTIN_STEPS.find((s) => s.id === LINE_PARAGRAPHS_STEP);
    if (step?.kind !== "scene") throw new Error("not a scene step");
    const contents = "---\nstatus: draft\nchapter: One\n---\nOne.\nTwo.";
    expect(step.run([{ title: "A", indent: 0, contents }], {}, { format: "md" })[0].contents).toBe(
      "---\nstatus: draft\nchapter: One\n---\nOne.\n\nTwo."
    );
  });

  it("never changes the words, and a second pass changes nothing (4,000 random scenes)", () => {
    const pool = [
      "", "", "She left.", "and went on", "\tTabbed.", "    Four spaces.", "　全角。", "***", "* * *", "---", "#", "# Head",
      "- item", "  - nested", "  carried", "1. first", "> quote", ">> deep", ">", "| a | b |", "|---|---|", "a | b",
      "```", "~~~", "<center>", "</center>", '<p align="right">x', "y</p>", "%% open", "shut %%", "<!-- a", "b -->",
      "[^1]: note", "broken\\", "broken<br>", "two spaces.  ", "{odd}", "`code`", "\t***", "\t> tabbed quote",
    ];
    let seed = 20261226;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed % n;
    };
    const words = (s: string) => s.replace(/[\s>]+/g, "");
    for (let k = 0; k < 4000; k++) {
      const src = Array.from({ length: 1 + rnd(12) }, () => pool[rnd(pool.length)]).join("\n");
      const once = separateLines(src);
      expect(words(once), JSON.stringify(src)).toBe(words(src));
      expect(separateLines(once), JSON.stringify(src)).toBe(once);
    }
  });
});

describe("telling one-Enter prose from other single line breaks", () => {
  const verse = lines("Roses are red,", "Violets are blue,", "Sugar is sweet,", "And so are you.");

  it("counts paragraphs that would be joined", () => {
    expect(countLines(SCENE)).toEqual({ joined: 3, wrapped: 0, separated: 0 });
    expect(isLinePerParagraph(countLines(SCENE))).toBe(true);
  });

  it("doesn't count text wrapped at a fixed width", () => {
    const wrapped = lines(
      "It was a dark and stormy night, and the rain fell in",
      "torrents, except at occasional intervals, when it was",
      "checked by a violent gust of wind which swept up the",
      "streets. For it is in London that our scene lies.",
      "Through one of the obscurest quarters of the city a",
      "man was wending his solitary way."
    );
    // One line happens to end with a full stop; the rest show it's wrapped.
    expect(countLines(wrapped)).toMatchObject({ joined: 1, wrapped: 4 });
    expect(paragraphsRunTogether(countLines(wrapped))).toBe(0);
  });

  it("doesn't take a verse in ordinary prose for the writer's habit", () => {
    const counts = countLines([..."abcdef"].map((c) => `Paragraph ${c}.`).join("\n\n") + `\n\n${verse}`);
    expect(paragraphsRunTogether(counts)).toBe(3);
    expect(isLinePerParagraph(counts)).toBe(false);
  });

  it("raises the notice only for a book typed that way", () => {
    expect(paragraphsLostToJoining([SCENE, SCENE, SCENE, SCENE])).toBe(12);
    expect(paragraphsLostToJoining([verse])).toBe(0); // one short poem
    expect(paragraphsLostToJoining([SCENE.split("\n").join("\n\n")])).toBe(0);
  });

  it("doesn't count frontmatter, comments or markers on their own line", () => {
    const texts = Array.from({ length: 12 }, () => "---\nPov: Anna\nPlace: Rome\nDay: 3\n---\nOne.\n[TODO: Check this]\n%% A note %%");
    expect(paragraphsLostToJoining(texts)).toBe(0);
  });
});

describe("the pre-export check", () => {
  const scenes = [
    { title: "Typed with one Enter", text: SCENE },
    { title: "Spaced", text: "One.\n\nTwo." },
  ];

  it("names the scenes and offers the step", () => {
    const found = preflight(scenes).find((f) => f.rule === "joined-lines");
    expect(found).toMatchObject({ count: 3, scenes: ["Typed with one Enter"], fixStep: LINE_PARAGRAPHS_STEP });
  });

  it("is quiet once the step is on", () => {
    expect(preflight(scenes, undefined, [LINE_PARAGRAPHS_STEP]).map((f) => f.rule)).not.toContain("joined-lines");
  });
});

describe("turnOnSceneStep", () => {
  it("puts the step before the alignment step, once, and keeps the others' options", () => {
    const config = resolveCompileValue(undefined);
    config.sceneSteps.push({ id: "group-by-chapter", options: { level: 2, number: "words" } });
    turnOnSceneStep(config, LINE_PARAGRAPHS_STEP);
    turnOnSceneStep(config, LINE_PARAGRAPHS_STEP);
    expect(config.sceneSteps.map((s) => s.id)).toEqual([
      "strip-frontmatter", "remove-comments", "remove-todos", "flatten-links", "line-paragraphs", "html-align", "group-by-chapter",
    ]);
    expect(config.sceneSteps[6].options).toEqual({ level: 2, number: "words" });
  });
});
