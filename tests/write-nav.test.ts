/**
 * Write's navigator model: the grouping the panel draws, and the signature that
 * lets a store refresh skip the rebuild when nothing the list shows changed.
 */
import { describe, expect, it } from "vitest";
import { NavScene, navItems, navSignature } from "../src/views/write-nav";
import type { StructureGroup } from "../src/outliner/structure";

const sc = (title: string, chapter?: string, extra: Partial<NavScene> = {}): NavScene => ({
  path: `${title}.md`,
  title,
  inactive: false,
  hasFile: true,
  status: "draft",
  chapter,
  ...extra,
});

/** Compact view: "s:Title", "s:Title[Chapter]" (one-scene chapter), "h:Chapter(+)" / "h:Chapter(-)" (open / folded). */
const show = (scenes: NavScene[], chapters?: StructureGroup[], collapsed: string[] = []) =>
  navItems(scenes, chapters, new Set(collapsed)).map((it) =>
    it.kind === "scene"
      ? `s:${scenes[it.scene].title}${it.chapterLabel ? `[${it.chapterLabel}]` : ""}`
      : `h:${it.title}(${it.collapsed ? "-" : "+"})`
  );

describe("navItems", () => {
  it("lists chapterless scenes as plain rows", () => {
    expect(show([sc("A"), sc("B")])).toEqual(["s:A", "s:B"]);
  });

  it("collapses a one-scene chapter to a single row carrying the chapter name", () => {
    expect(show([sc("A", "One"), sc("B", "Two")])).toEqual(["s:A[One]", "s:B[Two]"]);
  });

  it("groups a multi-scene chapter under a header, members after it", () => {
    expect(show([sc("A"), sc("B", "One"), sc("C", "One"), sc("D")])).toEqual([
      "s:A",
      "h:One(+)",
      "s:B",
      "s:C",
      "s:D",
    ]);
  });

  it("hides a folded chapter's members, keyed by its first scene's title", () => {
    const scenes = [sc("B", "One"), sc("C", "One"), sc("D", "Two"), sc("E", "Two")];
    expect(show(scenes, undefined, ["B"])).toEqual(["h:One(-)", "h:Two(+)", "s:D", "s:E"]);
    // Folding by chapter TITLE does nothing: the key is the run's first scene.
    expect(show(scenes, undefined, ["One"])).toEqual(["h:One(+)", "s:B", "s:C", "h:Two(+)", "s:D", "s:E"]);
  });

  it("keeps two same-named chapters side by side apart when an anchor splits them (#58)", () => {
    const scenes = [sc("A", "Alice"), sc("B", "Alice"), sc("C", "Alice"), sc("D", "Alice")];
    const chapters: StructureGroup[] = [
      { id: "c1", title: "Alice", firstScene: "A" },
      { id: "c2", title: "Alice", firstScene: "C" },
    ];
    expect(show(scenes, chapters)).toEqual(["h:Alice(+)", "s:A", "s:B", "h:Alice(+)", "s:C", "s:D"]);
    // Folding the first leaves the second open.
    expect(show(scenes, chapters, ["A"])).toEqual(["h:Alice(-)", "h:Alice(+)", "s:C", "s:D"]);
  });

  it("puts a scene whose note is missing outside any chapter", () => {
    const scenes = [sc("A", "One"), sc("B", "One", { hasFile: false, path: null }), sc("C", "One")];
    expect(show(scenes)).toEqual(["s:A[One]", "s:B", "s:C[One]"]);
  });

  it("gives a header its members' indices", () => {
    const items = navItems([sc("A"), sc("B", "One"), sc("C", "One")], undefined, new Set());
    expect(items[1]).toEqual({ kind: "head", key: "B", title: "One", collapsed: false, members: [1, 2] });
  });
});

describe("navSignature", () => {
  const sig = (scenes: NavScene[], collapsed: string[] = [], extra = "") =>
    navSignature(scenes, navItems(scenes, undefined, new Set(collapsed)), extra);
  const base = [sc("A", "One"), sc("B", "One"), sc("C")];

  it("is equal for the same list (a save that changed only the prose)", () => {
    expect(sig(base)).toBe(sig(base.map((s) => ({ ...s }))));
  });

  it("changes with anything a row shows", () => {
    const before = sig(base);
    const edit = (i: number, patch: Partial<NavScene>) => sig(base.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    expect(edit(2, { status: "final" })).not.toBe(before);
    expect(edit(2, { title: "C2", path: "C2.md" })).not.toBe(before);
    expect(edit(2, { inactive: true })).not.toBe(before);
    expect(edit(2, { chapter: "One" })).not.toBe(before);
    expect(edit(2, { hasFile: false })).not.toBe(before);
    expect(sig([base[1], base[0], base[2]])).not.toBe(before);
  });

  it("changes when a chapter folds or the panel state changes", () => {
    expect(sig(base, ["A"])).not.toBe(sig(base));
    expect(sig(base, [], "stream:A.md")).not.toBe(sig(base));
  });
});
