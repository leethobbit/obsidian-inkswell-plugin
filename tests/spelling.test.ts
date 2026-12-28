import { describe, expect, it } from "vitest";
import { fitSuggestion, wordRangeAt } from "../src/lib/spelling";

describe("wordRangeAt", () => {
  const text = "She recieved teh letter. Then recieved another.";

  it("finds the word under the click, at either end and in the middle", () => {
    for (const pos of [4, 8, 12]) expect(wordRangeAt(text, pos, "recieved")).toEqual({ from: 4, to: 12 });
  });

  it("takes the occurrence that was clicked, not the first one", () => {
    expect(wordRangeAt(text, 33, "recieved")).toEqual({ from: 30, to: 38 });
  });

  it("is null when the word isn't at the click", () => {
    expect(wordRangeAt(text, 20, "recieved")).toBeNull();
    expect(wordRangeAt(text, 13, "zzz")).toBeNull();
    expect(wordRangeAt(text, 4, "")).toBeNull();
  });

  it("is null for a word with formatting inside it (the file reads differently)", () => {
    expect(wordRangeAt("a mis**spel**t word", 6, "misspelt")).toBeNull();
  });

  it("skips the same letters inside a longer word", () => {
    expect(wordRangeAt("tehy", 1, "teh")).toBeNull();
    expect(wordRangeAt("tehé", 1, "teh")).toBeNull();
    expect(wordRangeAt("*teh*", 2, "teh")).toEqual({ from: 1, to: 4 });
    // Click between two occurrences: the first is part of a longer word.
    expect(wordRangeAt("xteh teh", 5, "teh")).toEqual({ from: 5, to: 8 });
  });

  it("handles the start and end of the text", () => {
    expect(wordRangeAt("teh", 0, "teh")).toEqual({ from: 0, to: 3 });
    expect(wordRangeAt("teh", 3, "teh")).toEqual({ from: 0, to: 3 });
  });
});

describe("fitSuggestion", () => {
  it("keeps the dictionary's straight apostrophe by default", () => {
    expect(fitSuggestion("don't", "dont", false)).toBe("don't");
  });
  it("curls it when smart quotes are on or the word already has a curly one", () => {
    expect(fitSuggestion("don't", "dont", true)).toBe("don’t");
    expect(fitSuggestion("wouldn't", "woudln’t", false)).toBe("wouldn’t");
  });
});
