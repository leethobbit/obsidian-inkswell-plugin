/**
 * Serial arcs (serial Plan pane): ranges of release units anchored on their
 * first scene. One file per chapter leads, since that's the user's layout.
 */
import { describe, expect, it } from "vitest";
import {
  Arc,
  anchorArc,
  arcRanges,
  arcState,
  parseArcs,
  passArcAnchors,
  removeArc,
  renameSceneInArcs,
  unanchorArc,
  upsertArc,
} from "../src/serial/arcs";
import { releaseUnits } from "../src/serial/units";

const chapters = (n: number, archived: number[] = []) =>
  Array.from({ length: n }, (_, i) => ({ title: `Ch ${i + 1}`, ...(archived.includes(i) ? { inactive: true } : {}) }));

const layoutOf = (scenes: { title: string; chapter?: string; inactive?: boolean }[], arcs: Arc[]) => {
  const units = releaseUnits(scenes, undefined);
  const layout = arcRanges(units, scenes.map((s) => s.title), arcs);
  return { units, layout, spans: layout.groups.map((g) => [g.arc?.title ?? null, g.start, g.end]) };
};

describe("parseArcs", () => {
  it("drops entries without id or title, normalizes optional fields, keeps unknown keys", () => {
    const arcs = parseArcs([
      { id: "a", title: "One", firstScene: "Ch 1", targetChapters: 12, future: 1 },
      { id: "b", title: "  " },
      { title: "No id" },
      "junk",
      { id: "c", title: "Two", firstScene: "", summary: "", targetChapters: 2.5 },
    ]);
    expect(arcs).toEqual([
      { id: "a", title: "One", firstScene: "Ch 1", targetChapters: 12, future: 1 },
      { id: "c", title: "Two" },
    ]);
    expect(parseArcs(undefined)).toEqual([]);
  });
});

describe("arcRanges", () => {
  it("no arcs: one group without an arc covers every unit", () => {
    expect(layoutOf(chapters(4), []).spans).toEqual([[null, 0, 4]]);
  });

  it("arcs run from their anchor to the next one; units before the first anchor form a no-arc group", () => {
    const { spans } = layoutOf(chapters(10), [
      { id: "2", title: "Two", firstScene: "Ch 7" },
      { id: "1", title: "One", firstScene: "Ch 3" },
    ]);
    expect(spans).toEqual([
      [null, 0, 2],
      ["One", 2, 6],
      ["Two", 6, 10],
    ]);
  });

  it("an arc anchored on the first chapter leaves no no-arc group", () => {
    expect(layoutOf(chapters(3), [{ id: "1", title: "One", firstScene: "Ch 1" }]).spans).toEqual([["One", 0, 3]]);
  });

  it("planned arcs (no anchor) and missing anchors stay out of the groups", () => {
    const { layout } = layoutOf(chapters(3), [
      { id: "p", title: "Later" },
      { id: "m", title: "Gone", firstScene: "Deleted chapter" },
    ]);
    expect(layout.planned.map((a) => a.title)).toEqual(["Later"]);
    expect(layout.missing.map((a) => a.title)).toEqual(["Gone"]);
    expect(layout.groups).toHaveLength(1);
  });

  it("an archived anchor starts the arc at the next counted unit", () => {
    const { spans } = layoutOf(chapters(5, [2]), [{ id: "1", title: "One", firstScene: "Ch 3" }]);
    // Units: Ch1, Ch2, Ch4, Ch5 (Ch 3 archived) → the arc starts at Ch 4 (unit index 2).
    expect(spans).toEqual([
      [null, 0, 2],
      ["One", 2, 4],
    ]);
  });

  it("an anchor inside a multi-scene chapter starts the arc at that chapter", () => {
    const scenes = [
      { title: "a", chapter: "One" },
      { title: "b", chapter: "One" },
      { title: "c", chapter: "Two" },
      { title: "d", chapter: "Two" },
    ];
    expect(layoutOf(scenes, [{ id: "x", title: "X", firstScene: "d" }]).spans).toEqual([
      [null, 0, 1],
      ["X", 1, 2],
    ]);
  });

  it("two arcs on one unit: the earlier config entry keeps it, the other reads as planned", () => {
    const { layout, spans } = layoutOf(chapters(3), [
      { id: "1", title: "First", firstScene: "Ch 2" },
      { id: "2", title: "Second", firstScene: "Ch 2" },
    ]);
    expect(spans).toEqual([
      [null, 0, 1],
      ["First", 1, 3],
    ]);
    expect(layout.planned.map((a) => a.title)).toEqual(["Second"]);
  });

  it("an anchor past every counted unit (archived last chapter) reads as planned", () => {
    const { layout } = layoutOf(chapters(3, [2]), [{ id: "1", title: "One", firstScene: "Ch 3" }]);
    expect(layout.planned.map((a) => a.title)).toEqual(["One"]);
  });
});

describe("arc ops", () => {
  const base: Arc[] = [
    { id: "1", title: "One", firstScene: "Ch 1" },
    { id: "2", title: "Two" },
  ];

  it("upsertArc patches named fields only and appends new arcs; an empty value removes a field", () => {
    const withFuture = [{ ...base[0], later: true } as Arc, base[1]];
    const next = upsertArc(withFuture, "1", { summary: "Kai arrives", targetChapters: 20 });
    expect(next[0]).toEqual({ id: "1", title: "One", firstScene: "Ch 1", later: true, summary: "Kai arrives", targetChapters: 20 });
    expect(upsertArc(next, "1", { summary: "" })[0]).not.toHaveProperty("summary");
    expect(upsertArc(base, "3", { title: "Three" }).map((a) => a.id)).toEqual(["1", "2", "3"]);
    // An arc can't lose its title.
    expect(upsertArc(base, "4", { summary: "no title" })).toEqual(base);
  });

  it("anchorArc moves another arc off that scene; unanchorArc makes an arc planned", () => {
    const anchored = anchorArc(base, "2", "Ch 1");
    expect(anchored).toEqual([
      { id: "1", title: "One" },
      { id: "2", title: "Two", firstScene: "Ch 1" },
    ]);
    expect(unanchorArc(anchored, "2")[1]).toEqual({ id: "2", title: "Two" });
    expect(removeArc(base, "1").map((a) => a.id)).toEqual(["2"]);
  });

  it("renameSceneInArcs rewrites the anchor, null when nothing matches", () => {
    expect(renameSceneInArcs(base, "Ch 1", "Prologue")).toEqual([
      { id: "1", title: "One", firstScene: "Prologue" },
      { id: "2", title: "Two" },
    ]);
    expect(renameSceneInArcs(base, "Ch 9", "x")).toBeNull();
    expect(renameSceneInArcs(undefined, "Ch 1", "x")).toBeNull();
  });

  it("passArcAnchors hands the anchor to the next scene, or makes the arc planned at the end", () => {
    const order = [{ title: "Ch 1" }, { title: "Ch 2" }];
    expect(passArcAnchors(base, order, "Ch 1")).toEqual([
      { id: "1", title: "One", firstScene: "Ch 2" },
      { id: "2", title: "Two" },
    ]);
    const atEnd: Arc[] = [{ id: "1", title: "One", firstScene: "Ch 2" }];
    expect(passArcAnchors(atEnd, order, "Ch 2")).toEqual([{ id: "1", title: "One" }]);
    expect(passArcAnchors(base, order, "Ch 2")).toBeNull();
  });
});

describe("arcState", () => {
  const { layout } = layoutOf(chapters(4), [
    { id: "1", title: "One", firstScene: "Ch 1" },
    { id: "2", title: "Two", firstScene: "Ch 3" },
  ]);

  it("complete once every unit is posted and a later arc has chapters", () => {
    expect(arcState(layout.groups[0], layout, [true, true, false, false], false)).toBe("complete");
    expect(arcState(layout.groups[0], layout, [true, false, false, false], false)).toBe("current");
  });

  it("an arc readers haven't reached is planned, even with chapters in it", () => {
    expect(arcState(layout.groups[1], layout, [true, false, false, false], false)).toBe("planned");
    expect(arcState(layout.groups[1], layout, [false, false, false, false], false)).toBe("planned");
  });

  it("an arc with nothing posted is current when readers pick up there next", () => {
    expect(arcState(layout.groups[0], layout, [false, false, false, false], false)).toBe("current");
    expect(arcState(layout.groups[1], layout, [true, true, false, false], false)).toBe("current");
  });

  it("the last arc stays current when caught up, unless the serial is complete", () => {
    expect(arcState(layout.groups[1], layout, [true, true, true, true], false)).toBe("current");
    expect(arcState(layout.groups[1], layout, [true, true, true, true], true)).toBe("complete");
  });
});
