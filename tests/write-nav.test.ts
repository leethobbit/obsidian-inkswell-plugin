/**
 * Write's navigator model: the grouping the panel draws, and the signature that
 * lets a store refresh skip the rebuild when nothing the list shows changed.
 */
import { describe, expect, it } from "vitest";
import { NavScene, navItems, navSignature } from "../src/views/write-nav";
import type { StructureGroup } from "../src/outliner/structure";
import { readNumbering } from "../src/compile/chapter-numbers";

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

  it("shows a one-scene chapter's name once when it matches the scene title (#93)", () => {
    expect(show([sc("The Storm", "the storm "), sc("B", "Two")])).toEqual(["s:The Storm", "s:B[Two]"]);
    const [row] = navItems([sc("The Storm", "The Storm")], undefined, new Set());
    expect(row).toEqual({ kind: "scene", scene: 0, chapterRow: true });
  });
});

describe("navItems with chapter headers always on (#106)", () => {
  const always = (scenes: NavScene[], collapsed: string[] = []) =>
    navItems(scenes, undefined, new Set(collapsed), null, true).map((it) =>
      it.kind === "scene" ? `s:${scenes[it.scene].title}` : `h:${it.title}(${it.collapsed ? "-" : "+"})`
    );

  it("gives a one-scene chapter a header like any other; chapterless scenes stay plain", () => {
    const scenes = [sc("P"), sc("A", "One"), sc("B", "Two"), sc("C", "Two")];
    expect(always(scenes)).toEqual(["s:P", "h:One(+)", "s:A", "h:Two(+)", "s:B", "s:C"]);
  });

  it("folds one, and keeps a chapter named like its scene apart from it", () => {
    expect(always([sc("Storm", "Storm"), sc("B", "Two")], ["Storm"])).toEqual(["h:Storm(-)", "h:Two(+)", "s:B"]);
  });

  it("puts the chapter's number on the header", () => {
    const items = navItems([sc("A", "One")], undefined, new Set(), readNumbering({ number: "digits" }), true);
    expect(items[0]).toMatchObject({ kind: "head", title: "One", number: "1" });
  });
});

describe("navItems chapter numbers (#93)", () => {
  /** "3:Title" for a numbered chapter (header or one-scene row), "-:Title" for an unnumbered one; plain scenes dropped. */
  const numbers = (scenes: NavScene[], options: Record<string, unknown>, chapters?: StructureGroup[]) =>
    navItems(scenes, chapters, new Set(), readNumbering(options)).flatMap((it) => {
      if (it.kind === "head") return [`${it.number ?? "-"}:${it.title}`];
      if (it.chapterRow) return [`${it.number ?? "-"}:${scenes[it.scene].chapter}`];
      return [];
    });

  it("adds no numbers when compile doesn't number chapters", () => {
    const items = navItems([sc("A", "One"), sc("B", "Two"), sc("C", "Two")], undefined, new Set(), null);
    expect(items.some((it) => "number" in it)).toBe(false);
  });

  it("numbers chapters by position, skipping the unnumbered names without using a number up", () => {
    const scenes = [
      sc("P", "Prologue"),
      sc("A", "The Storm"),
      sc("B", "The Storm"),
      sc("I", "Interlude: Rain"),
      sc("C", "After"),
      sc("E", "Epilogue"),
    ];
    expect(numbers(scenes, { number: "digits" })).toEqual([
      "-:Prologue",
      "1:The Storm",
      "-:Interlude: Rain",
      "2:After",
      "-:Epilogue",
    ]);
  });

  it("uses roman numerals for roman, digits for words", () => {
    const scenes = [sc("A", "One"), sc("B", "Two"), sc("C", "Three"), sc("D", "Four")];
    expect(numbers(scenes, { number: "roman" })).toEqual(["I:One", "II:Two", "III:Three", "IV:Four"]);
    expect(numbers(scenes, { number: "words" })).toEqual(["1:One", "2:Two", "3:Three", "4:Four"]);
  });

  it("honours a custom skip list, and [] numbers every chapter", () => {
    const scenes = [sc("P", "Prologue"), sc("A", "Fixtures"), sc("B", "Two")];
    expect(numbers(scenes, { number: "digits", unnumbered: ["Fixtures"] })).toEqual(["1:Prologue", "-:Fixtures", "2:Two"]);
    expect(numbers(scenes, { number: "digits", unnumbered: [] })).toEqual(["1:Prologue", "2:Fixtures", "3:Two"]);
  });

  it("gives no number to a chapter that won't compile (all archived), like the compile does", () => {
    const scenes = [sc("A", "One"), sc("B", "Gone", { inactive: true }), sc("C", "Three")];
    expect(numbers(scenes, { number: "digits" })).toEqual(["1:One", "-:Gone", "2:Three"]);
    // One live scene is enough to keep the chapter's number.
    const partly = [sc("A", "One"), sc("B", "Two", { inactive: true }), sc("C", "Two"), sc("D", "Three")];
    expect(numbers(partly, { number: "digits" })).toEqual(["1:One", "2:Two", "3:Three"]);
  });

  it("numbers two same-named chapters split by an anchor separately (#58)", () => {
    const scenes = [sc("A", "Alice"), sc("B", "Alice"), sc("C", "Alice"), sc("D", "Alice")];
    const chapters: StructureGroup[] = [
      { id: "c1", title: "Alice", firstScene: "A" },
      { id: "c2", title: "Alice", firstScene: "C" },
    ];
    expect(numbers(scenes, { number: "digits" }, chapters)).toEqual(["1:Alice", "2:Alice"]);
  });

  it("keeps the number on a folded chapter's header", () => {
    const scenes = [sc("A", "One"), sc("B", "One")];
    const [head] = navItems(scenes, undefined, new Set(["A"]), readNumbering({ number: "digits" }));
    expect(head).toMatchObject({ kind: "head", collapsed: true, number: "1" });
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

  it("changes when compile starts numbering chapters", () => {
    expect(navSignature(base, navItems(base, undefined, new Set(), readNumbering({ number: "digits" })))).not.toBe(
      sig(base)
    );
  });

  it("changes when a chapter folds or the panel state changes", () => {
    expect(sig(base, ["A"])).not.toBe(sig(base));
    expect(sig(base, [], "stream:A.md")).not.toBe(sig(base));
  });
});
