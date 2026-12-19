/**
 * Serial release units (plan D2): a release unit is a chapter run, or a single
 * scene with no chapter. One file per chapter (no `chapter` strings at all) is
 * the leading case, since that's how the user's own serial is laid out.
 */
import { describe, expect, it } from "vitest";
import { releaseUnits, unitReleases, summarizeReleases } from "../src/serial/units";
import type { SceneRelease } from "../src/serial/units";
import type { StructureGroup } from "../src/outliner/structure";

const s = (title: string, chapter?: string, inactive?: boolean) => ({
  title,
  ...(chapter ? { chapter } : {}),
  ...(inactive ? { inactive } : {}),
});

describe("releaseUnits", () => {
  it("one file per chapter: every unassigned scene is its own unit, numbered in manuscript order", () => {
    const units = releaseUnits([s("Ch 1"), s("Ch 2"), s("Ch 3")], undefined);
    expect(units.map((u) => [u.number, u.kind, u.title, u.indices])).toEqual([
      [1, "scene", "Ch 1", [0]],
      [2, "scene", "Ch 2", [1]],
      [3, "scene", "Ch 3", [2]],
    ]);
    expect(units.map((u) => u.id)).toEqual(["s:Ch 1", "s:Ch 2", "s:Ch 3"]);
  });

  it("an archived scene is not a unit, and the numbers close up", () => {
    const units = releaseUnits([s("Ch 1"), s("Old 2", undefined, true), s("Ch 2")], undefined);
    expect(units.map((u) => [u.number, u.title, u.indices])).toEqual([
      [1, "Ch 1", [0]],
      [2, "Ch 2", [2]],
    ]);
  });

  it("multi-scene chapters: one unit per run, with its counted scenes", () => {
    const units = releaseUnits(
      [s("a", "One"), s("b", "One"), s("c", "Two"), s("d", "Two", true), s("e", "Two")],
      undefined
    );
    expect(units.map((u) => [u.number, u.kind, u.title, u.indices])).toEqual([
      [1, "chapter", "One", [0, 1]],
      [2, "chapter", "Two", [2, 4]],
    ]);
    expect(units[0].id).toBe("c:One");
  });

  it("mixes chapters and unassigned scenes in manuscript order", () => {
    const units = releaseUnits([s("Prologue"), s("a", "One"), s("b", "One"), s("Interlude"), s("c", "Two")], undefined);
    expect(units.map((u) => `${u.number}:${u.kind}:${u.title}`)).toEqual([
      "1:scene:Prologue",
      "2:chapter:One",
      "3:scene:Interlude",
      "4:chapter:Two",
    ]);
  });

  it("same-named chapters stay separate units (#58)", () => {
    const chapters: StructureGroup[] = [
      { id: "k1", title: "Mara", firstScene: "a" },
      { id: "k2", title: "Mara", firstScene: "c" },
    ];
    const units = releaseUnits([s("a", "Mara"), s("b", "Mara"), s("c", "Mara")], chapters);
    expect(units.map((u) => [u.id, u.indices])).toEqual([
      ["k1", [0, 1]],
      ["k2", [2]],
    ]);
  });

  it("a chapter whose only scenes are archived is not a unit (#83)", () => {
    const units = releaseUnits([s("a", "One"), s("b", "Two", true), s("c", "Three")], undefined);
    expect(units.map((u) => u.title)).toEqual(["One", "Three"]);
  });

  it("archiving a chapter's anchor scene doesn't merge it into a same-named neighbour (#83)", () => {
    const chapters: StructureGroup[] = [
      { id: "k1", title: "Mara", firstScene: "a" },
      { id: "k2", title: "Mara", firstScene: "c" },
    ];
    const units = releaseUnits([s("a", "Mara"), s("b", "Mara"), s("c", "Mara", true), s("d", "Mara")], chapters);
    expect(units.map((u) => [u.id, u.indices])).toEqual([
      ["k1", [0, 1]],
      ["k2", [3]],
    ]);
  });

  it("an empty manuscript has no units", () => {
    expect(releaseUnits([], undefined)).toEqual([]);
  });
});

describe("unitReleases", () => {
  const facts = (list: SceneRelease[]) => (i: number) => list[i];

  it("a unit is posted when every counted scene is; its date is the latest one", () => {
    const units = releaseUnits([s("a", "One"), s("b", "One"), s("c", "Two"), s("d", "Two")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: "2026-01-02", status: "final", words: 100 },
        { posted: "2026-01-05", status: "final", words: 50 },
        { posted: "2026-01-09", status: "final", words: 70 },
        { posted: null, status: "written", words: 30 },
      ]),
      "written"
    );
    expect(rel.map((r) => [r.posted, r.partlyPosted, r.words])).toEqual([
      ["2026-01-05", false, 150],
      [null, true, 100],
    ]);
  });

  it("ready = every counted scene has reached bufferFrom; a missing status never counts", () => {
    const units = releaseUnits([s("Ch 1"), s("Ch 2"), s("Ch 3"), s("Ch 4")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: null, status: "written", words: 1 },
        { posted: null, status: "final", words: 1 },
        { posted: null, status: "draft", words: 1 },
        { posted: null, words: 1 },
      ]),
      "written"
    );
    expect(rel.map((r) => r.ready)).toEqual([true, true, false, false]);
    const strict = unitReleases(units, facts([{ posted: null, status: "written", words: 1 }, { posted: null, status: "final", words: 1 }, { posted: null, words: 1 }, { posted: null, words: 1 }]), "final");
    expect(strict.map((r) => r.ready)).toEqual([false, true, false, false]);
  });

  it("one file per chapter: the unit's target is its scene's targetWords", () => {
    const units = releaseUnits([s("Ch 1"), s("Ch 2")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: null, words: 2140, target: 3000 },
        { posted: null, words: 900 },
      ]),
      "written"
    );
    expect(rel.map((r) => [r.words, r.target])).toEqual([
      [2140, 3000],
      [900, 0],
    ]);
  });

  it("a multi-scene chapter sums its scenes' targets; scenes without one add nothing", () => {
    const units = releaseUnits([s("a", "One"), s("b", "One"), s("c", "One")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: null, words: 1000, target: 1500 },
        { posted: null, words: 800 },
        { posted: null, words: 600, target: 1000 },
      ]),
      "written"
    );
    expect(rel.map((r) => [r.words, r.target])).toEqual([[2400, 2500]]);
  });

  it("an archived scene's target doesn't count toward its chapter", () => {
    const units = releaseUnits([s("a", "One"), s("b", "One", true), s("c", "One")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: null, words: 1000, target: 1500 },
        { posted: null, words: 5000, target: 9000 },
        { posted: null, words: 600, target: 1000 },
      ]),
      "written"
    );
    expect(rel.map((r) => [r.words, r.target])).toEqual([[1600, 2500]]);
  });

  it("a zero, negative or non-finite target is no target", () => {
    const units = releaseUnits([s("Ch 1"), s("Ch 2"), s("Ch 3"), s("Ch 4")], undefined);
    const rel = unitReleases(
      units,
      facts([
        { posted: null, words: 1, target: 0 },
        { posted: null, words: 1, target: -500 },
        { posted: null, words: 1, target: Number.NaN },
        { posted: null, words: 1, target: Number.POSITIVE_INFINITY },
      ]),
      "written"
    );
    expect(rel.map((r) => r.target)).toEqual([0, 0, 0, 0]);
  });
});

describe("summarizeReleases", () => {
  const units = (n: number) => releaseUnits(Array.from({ length: n }, (_, i) => s(`Ch ${i + 1}`)), undefined);
  const run = (spec: string) => {
    // One char per chapter: P = posted, R = ready (unposted), d = not ready.
    const rel = unitReleases(
      units(spec.length),
      (i) => ({
        posted: spec[i] === "P" ? "2026-01-01" : null,
        status: spec[i] === "d" ? "draft" : "written",
        words: 10,
      }),
      "written"
    );
    return summarizeReleases(rel);
  };

  it("the acceptance case: 30 posted, 9 written → buffer 9", () => {
    const sum = run("P".repeat(30) + "R".repeat(9) + "dd");
    expect(sum).toMatchObject({ total: 41, posted: 30, buffer: 9, bufferWords: 90, readyLater: 0, gaps: [] });
    expect(sum.next).toBe(31);
  });

  it("the buffer stops at the first chapter that isn't ready; ready ones after it are counted apart", () => {
    const sum = run("PPRRdRR");
    expect(sum).toMatchObject({ posted: 2, buffer: 2, readyLater: 2, next: 3 });
  });

  it("counts from after the LAST posted chapter; unposted ones before it are gaps", () => {
    const sum = run("PRPPRd");
    expect(sum).toMatchObject({ posted: 3, buffer: 1, gaps: [2], next: 5 });
  });

  it("nothing posted yet: the buffer counts from chapter 1", () => {
    expect(run("RRd")).toMatchObject({ posted: 0, buffer: 2, next: 1, gaps: [] });
  });

  it("everything posted: no buffer and no next chapter", () => {
    expect(run("PPP")).toMatchObject({ posted: 3, buffer: 0, next: null });
  });
});
