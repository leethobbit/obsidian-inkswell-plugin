/** Move up / Move down on the outline as drawn: one place at a time, into the
 *  chapter or act next door at the edge, and never off the end. */
import { describe, expect, it } from "vitest";
import { OutlineTree, buildOutline, topLevel } from "../src/outliner/outline";
import { stepChapter, stepScene } from "../src/outliner/outline-steps";

const scene = (title: string, chapter?: string) => ({ title, path: null, indent: 0, chapter });
const ACTS = [{ id: "a1", title: "I" }, { id: "a2", title: "II" }];
const book = (): OutlineTree =>
  buildOutline(
    ACTS,
    [
      { id: "p", title: "Pro", firstScene: "S0" },
      { id: "c1", title: "One", actId: "a1", firstScene: "S1" },
      { id: "c2", title: "Two", actId: "a1", firstScene: "S3" },
      { id: "c3", title: "Three", actId: "a2", firstScene: "S4" },
      { id: "c4", title: "Empty", actId: "a2" },
    ],
    [scene("S0", "Pro"), scene("S1", "One"), scene("S2", "One"), scene("S3", "Two"), scene("S4", "Three"), scene("U1"), scene("U2")]
  );

/** Everything as drawn: `I[One(S1 S2) Two(S3)]`. */
const draw = (t: OutlineTree): string => {
  const ch = (c: { title: string; scenes: { title: string }[] }) => `${c.title}(${c.scenes.map((s) => s.title).join(" ")})`;
  const parts = topLevel(t).map((p) =>
    p.kind === "act" ? `${p.act.title}[${p.act.chapters.map(ch).join(" ")}]` : p.chapters.map(ch).join(" ")
  );
  return [...parts, ...t.unassignedScenes.map((s) => s.title)].join(" ");
};
const step = (fn: typeof stepScene, id: string, down: boolean, t = book()): string | null => {
  const op = fn(t, id, down);
  return op && draw(op(t));
};

describe("stepScene", () => {
  it("starts from the book as drawn", () => {
    expect(draw(book())).toBe("Pro(S0) I[One(S1 S2) Two(S3)] II[Three(S4) Empty()] U1 U2");
  });
  it("passes its neighbour inside the chapter", () => {
    expect(step(stepScene, "S2", false)).toBe("Pro(S0) I[One(S2 S1) Two(S3)] II[Three(S4) Empty()] U1 U2");
    expect(step(stepScene, "S1", true)).toBe("Pro(S0) I[One(S2 S1) Two(S3)] II[Three(S4) Empty()] U1 U2");
  });
  it("goes into the chapter next door at the edge, also across acts and into an empty one", () => {
    expect(step(stepScene, "S1", false)).toBe("Pro(S0 S1) I[One(S2) Two(S3)] II[Three(S4) Empty()] U1 U2");
    expect(step(stepScene, "S2", true)).toBe("Pro(S0) I[One(S1) Two(S2 S3)] II[Three(S4) Empty()] U1 U2");
    expect(step(stepScene, "S3", true)).toBe("Pro(S0) I[One(S1 S2) Two()] II[Three(S3 S4) Empty()] U1 U2");
    expect(step(stepScene, "S4", true)).toBe("Pro(S0) I[One(S1 S2) Two(S3)] II[Three() Empty(S4)] U1 U2");
  });
  it("keeps scenes without a chapter among themselves", () => {
    expect(step(stepScene, "U2", false)).toBe("Pro(S0) I[One(S1 S2) Two(S3)] II[Three(S4) Empty()] U2 U1");
    expect(step(stepScene, "U1", false)).toBeNull();
    expect(step(stepScene, "U2", true)).toBeNull();
  });
  it("has nowhere to go at the ends, or for a scene that's gone", () => {
    expect(step(stepScene, "S0", false)).toBeNull();
    expect(step(stepScene, "nope", true)).toBeNull();
  });
});

describe("stepChapter", () => {
  it("passes its neighbour inside the act", () => {
    expect(step(stepChapter, "c1", true)).toBe("Pro(S0) I[Two(S3) One(S1 S2)] II[Three(S4) Empty()] U1 U2");
    expect(step(stepChapter, "c2", false)).toBe("Pro(S0) I[Two(S3) One(S1 S2)] II[Three(S4) Empty()] U1 U2");
  });
  it("goes into the act next door at the edge", () => {
    expect(step(stepChapter, "c2", true)).toBe("Pro(S0) I[One(S1 S2)] II[Two(S3) Three(S4) Empty()] U1 U2");
    expect(step(stepChapter, "c3", false)).toBe("Pro(S0) I[One(S1 S2) Two(S3) Three(S4)] II[Empty()] U1 U2");
    expect(step(stepChapter, "p", true)).toBe("I[Pro(S0) One(S1 S2) Two(S3)] II[Three(S4) Empty()] U1 U2");
    expect(step(stepChapter, "c1", false)).toBe("Pro(S0) One(S1 S2) I[Two(S3)] II[Three(S4) Empty()] U1 U2");
  });
  it("has nowhere to go at the ends", () => {
    expect(step(stepChapter, "p", false)).toBeNull();
    expect(step(stepChapter, "c4", true)).toBeNull();
    expect(step(stepChapter, "nope", true)).toBeNull();
  });
});
