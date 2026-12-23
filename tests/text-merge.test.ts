import { describe, expect, it } from "vitest";
import { mergeText } from "../src/lib/text-merge";

const lines = (...l: string[]) => l.join("\n");

describe("mergeText", () => {
  it("takes the one side that changed", () => {
    expect(mergeText("a", "b", "a")).toEqual({ text: "b", conflict: false });
    expect(mergeText("a", "a", "c")).toEqual({ text: "c", conflict: false });
    expect(mergeText("a", "x", "x")).toEqual({ text: "x", conflict: false });
  });

  it("applies edits to different paragraphs from both sides", () => {
    const base = lines("One.", "", "Two.", "", "Three.");
    const mine = lines("One!", "", "Two.", "", "Three.");
    const theirs = lines("One.", "", "Two.", "", "Three, revised.");
    expect(mergeText(base, mine, theirs)).toEqual({ text: lines("One!", "", "Two.", "", "Three, revised."), conflict: false });
  });

  it("keeps paragraphs added after a line the writer edited", () => {
    const base = "Mara leaves the city.";
    const mine = "Mara leaves the city..";
    const theirs = lines("Mara leaves the city.", "", "The storm.", "", "The ferry.");
    expect(mergeText(base, mine, theirs)).toEqual({
      text: lines("Mara leaves the city..", "", "The storm.", "", "The ferry."),
      conflict: false,
    });
  });

  it("keeps a paragraph added before one the other side deleted", () => {
    const base = lines("Keep.", "", "Drop me.");
    const mine = lines("Keep.", "");
    const theirs = lines("New first.", "", "Keep.", "", "Drop me.");
    expect(mergeText(base, mine, theirs).text).toBe(lines("New first.", "", "Keep.", ""));
  });

  it("applies the same edit made on both sides once", () => {
    const base = lines("One.", "", "Two.");
    const both = lines("One.", "", "Two!");
    const theirs = lines("Zero.", "", "One.", "", "Two!");
    expect(mergeText(base, both, theirs)).toEqual({ text: theirs, conflict: false });
  });

  it("keeps both versions, theirs first, when both changed the same line", () => {
    expect(mergeText("The keeper finds teh letter.", "The keeper finds the letter.", "The keeper finds a letter.")).toEqual({
      text: lines("The keeper finds a letter.", "", "The keeper finds the letter."),
      conflict: true,
    });
  });

  it("keeps both insertions at the same place", () => {
    const r = mergeText(lines("A.", "", "B."), lines("A.", "", "Mine.", "", "B."), lines("A.", "", "Theirs.", "", "B."));
    expect(r.conflict).toBe(true);
    expect(r.text).toContain("Mine.");
    expect(r.text).toContain("Theirs.");
    expect(r.text.startsWith("A.")).toBe(true);
    expect(r.text.endsWith("B.")).toBe(true);
  });

  it("a writer who cleared a section keeps what the other side added", () => {
    const r = mergeText("Old.", "", lines("Old.", "", "Added elsewhere."));
    expect(r.text.trim()).toBe("Added elsewhere.");
  });

  it("text typed into an empty copy is added to what the note holds", () => {
    expect(mergeText("", "Typed.", "Existing.")).toEqual({ text: lines("Existing.", "", "Typed."), conflict: true });
  });

  it("never drops a line from either side in a conflict", () => {
    const base = lines("a", "b", "c");
    const mine = lines("a", "B1", "B2", "c");
    const theirs = lines("a", "x", "c", "d");
    const { text } = mergeText(base, mine, theirs);
    for (const l of ["a", "B1", "B2", "x", "c", "d"]) expect(text.split("\n")).toContain(l);
  });
});
