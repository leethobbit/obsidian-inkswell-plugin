import { describe, expect, it } from "vitest";
import {
  DEFAULT_NUMBER_FORMAT,
  chapterHeadings,
  englishNumber,
  isUnnumbered,
  parseUnnumbered,
  readNumbering,
  romanNumeral,
  titleHasNumber,
  unnumberedText,
} from "../src/compile/chapter-numbers";
import { assembleManuscript } from "../src/compile/assemble";
import { CompileConfig, CompileScene, DEFAULT_COMPILE_CONFIG } from "../src/compile/types";

describe("number styles", () => {
  it("spells English numbers in title case", () => {
    expect(englishNumber(1)).toBe("One");
    expect(englishNumber(13)).toBe("Thirteen");
    expect(englishNumber(20)).toBe("Twenty");
    expect(englishNumber(21)).toBe("Twenty-One");
    expect(englishNumber(100)).toBe("One Hundred");
    expect(englishNumber(101)).toBe("One Hundred One");
    expect(englishNumber(342)).toBe("Three Hundred Forty-Two");
    expect(englishNumber(1000)).toBe("One Thousand");
    expect(englishNumber(10000)).toBe("10000");
  });

  it("writes Roman numerals", () => {
    expect(romanNumeral(1)).toBe("I");
    expect(romanNumeral(4)).toBe("IV");
    expect(romanNumeral(14)).toBe("XIV");
    expect(romanNumeral(49)).toBe("XLIX");
    expect(romanNumeral(1994)).toBe("MCMXCIV");
    expect(romanNumeral(4000)).toBe("4000");
  });
});

describe("readNumbering", () => {
  it("is off unless a known style is set", () => {
    expect(readNumbering({})).toBeNull();
    expect(readNumbering({ number: "bogus" })).toBeNull();
    expect(readNumbering({ number: true })).toBeNull();
  });

  it("fills the defaults for an absent or blank pattern and list", () => {
    const n = readNumbering({ number: "words", numberFormat: "   " });
    expect(n?.format).toBe(DEFAULT_NUMBER_FORMAT);
    expect(n?.unnumbered).toEqual(["Prologue", "Epilogue", "Interlude"]);
  });

  it("keeps an explicitly emptied skip list empty", () => {
    expect(readNumbering({ number: "digits", unnumbered: [] })?.unnumbered).toEqual([]);
  });

  it("round-trips the skip list through the panel's text", () => {
    expect(unnumberedText({})).toBe("Prologue, Epilogue, Interlude");
    expect(parseUnnumbered(" Prólogo, ,Epílogo ")).toEqual(["Prólogo", "Epílogo"]);
    expect(parseUnnumbered("序章、终章")).toEqual(["序章", "终章"]);
  });
});

describe("isUnnumbered", () => {
  const names = ["Prologue", "Epilogue"];
  it("matches the name alone or followed by punctuation, any case", () => {
    expect(isUnnumbered("Prologue", names)).toBe(true);
    expect(isUnnumbered("  prologue: The Fall", names)).toBe(true);
    expect(isUnnumbered("EPILOGUE — After", names)).toBe(true);
  });
  it("doesn't match a longer word or a name mid-title", () => {
    expect(isUnnumbered("Prologues", names)).toBe(false);
    expect(isUnnumbered("The Prologue", names)).toBe(false);
  });
});

describe("chapterHeadings", () => {
  const titles = ["Prologue", "The Fall", "Ashes", "Interlude: Rain", "Embers", "Epilogue"];

  it("numbers by position and skips the unnumbered chapters without spending a number", () => {
    const n = readNumbering({ number: "words" });
    expect(chapterHeadings(titles, n)).toEqual([
      "Prologue",
      "Chapter One: The Fall",
      "Chapter Two: Ashes",
      "Interlude: Rain",
      "Chapter Three: Embers",
      "Epilogue",
    ]);
  });

  it("follows the writer's pattern, {n} and {title} anywhere and more than once", () => {
    const n = readNumbering({ number: "roman", numberFormat: "{n}. {title} ({n})", unnumbered: [] });
    expect(chapterHeadings(["A", "B"], n)).toEqual(["I. A (I)", "II. B (II)"]);
    const bare = readNumbering({ number: "digits", numberFormat: "Capítulo {n}", unnumbered: [] });
    expect(chapterHeadings(["A", "B"], bare)).toEqual(["Capítulo 1", "Capítulo 2"]);
  });

  it("leaves titles alone without numbering", () => {
    expect(chapterHeadings(titles, null)).toEqual(titles);
  });
});

describe("titleHasNumber", () => {
  it("flags titles that already carry a number", () => {
    for (const t of ["Chapter 3", "chapter three", "Ch. 4", "12. The Fall", "12", "IV: Ashes", "XII. Rain"]) {
      expect(titleHasNumber(t), t).toBe(true);
    }
  });
  it("leaves ordinary titles alone", () => {
    for (const t of ["The Fall", "I Am Here", "Ivy", "Midnight", "Prologue", "1984s Child"]) {
      expect(titleHasNumber(t), t).toBe(false);
    }
  });
});

describe("group-by-chapter numbering (#93)", () => {
  const config = (options: Record<string, unknown>): CompileConfig => ({
    ...DEFAULT_COMPILE_CONFIG,
    sceneSteps: [{ id: "group-by-chapter", options: { level: 1, sceneBreak: "* * *", ...options } }],
    manuscriptSteps: [],
    separator: "\n\n",
  });
  const scenes: CompileScene[] = [
    { title: "p", indent: 0, contents: "Before.", chapter: "Prologue", chapterStart: true },
    { title: "a", indent: 0, contents: "One.", chapter: "Harbor", chapterStart: true },
    { title: "b", indent: 0, contents: "Two.", chapter: "Harbor" },
    { title: "loose", indent: 0, contents: "Loose." },
    // Same name as the chapter before the loose scene: still its own chapter (#58).
    { title: "c", indent: 0, contents: "Three.", chapter: "Harbor", chapterStart: true },
  ];

  it("numbers headed chapters by position; prologue and chapterless scenes take no number", () => {
    expect(assembleManuscript(scenes, config({ number: "digits" }))).toBe(
      "# Prologue\n\nBefore.\n\n# Chapter 1: Harbor\n\nOne.\n\n* * *\n\nTwo.\n\nLoose.\n\n# Chapter 2: Harbor\n\nThree."
    );
  });

  it("renumbers when chapters move: the number is never read from the title", () => {
    const moved = [scenes[4], scenes[1], scenes[2]].map((s) => ({ ...s, chapterStart: s.chapterStart }));
    moved[0] = { ...moved[0], chapter: "Storm" };
    expect(assembleManuscript(moved, config({ number: "words", unnumbered: [] }))).toBe(
      "# Chapter One: Storm\n\nThree.\n\n# Chapter Two: Harbor\n\nOne.\n\n* * *\n\nTwo."
    );
  });

  it("is unchanged without the number option (existing configs)", () => {
    expect(assembleManuscript(scenes.slice(0, 3), config({}))).toBe(
      "# Prologue\n\nBefore.\n\n# Harbor\n\nOne.\n\n* * *\n\nTwo."
    );
  });
});
