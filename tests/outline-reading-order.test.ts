/**
 * #102 — an outline edit moves only what it is told to move. The tree used to
 * be written back as acts, then act-less chapters, then unassigned scenes,
 * whatever the edit was, so renaming a chapter (or setting a word target, or
 * moving any scene) sent a prologue that sits outside the acts to the end of
 * the book.
 */
import { describe, expect, it } from "vitest";
import {
  OutlineTree,
  buildOutline,
  readingBlocks,
  sceneSlotForChapter,
  serializeOutline,
  topLevel,
} from "../src/outliner/outline";
import {
  OutlineOp,
  opAddAct,
  opAddChapter,
  opDeleteAct,
  opDeleteChapter,
  opMoveAct,
  opMoveChapter,
  opMoveChapterOutside,
  opMoveScene,
  opRenameAct,
  opRenameChapter,
  opSetChapterTarget,
  sameOutline,
} from "../src/outliner/outline-ops";
import { BoardItem, buildOutlineColumns, resolveActDrop } from "../src/outliner/board";
import { buildPlotGrid } from "../src/outliner/plotgrid";
import type { StructureGroup } from "../src/outliner/structure";

type SceneIn = { title: string; path: string | null; indent: number; chapter?: string; act?: string };
const scene = (title: string, chapter?: string, act?: string): SceneIn => ({
  title,
  path: `${title}.md`,
  indent: 0,
  chapter,
  act,
});

const ACTS: StructureGroup[] = [
  { id: "a1", title: "Act I" },
  { id: "a2", title: "Act II" },
];
/** The reporter's book: a prologue outside the acts, first in the manuscript. */
const CHAPTERS: StructureGroup[] = [
  { id: "p", title: "Prologue", firstScene: "Pro" },
  { id: "c1", title: "One", actId: "a1", firstScene: "s1" },
  { id: "c2", title: "Two", actId: "a2", firstScene: "s2" },
  { id: "c3", title: "Three", actId: "a2", firstScene: "s4" },
];
const SCENES: SceneIn[] = [
  scene("Pro", "Prologue"),
  scene("s1", "One", "Act I"),
  scene("s2", "Two", "Act II"),
  scene("s3", "Two", "Act II"),
  scene("s4", "Three", "Act II"),
];
const book = (): OutlineTree => buildOutline(ACTS, CHAPTERS, SCENES);

const order = (t: OutlineTree): string[] => serializeOutline(t).order.map((s) => s.title);
const chapterOrder = (t: OutlineTree): string[] => serializeOutline(t).chapters.map((c) => c.title);

/** What the vault holds after a write, read back (a save and reload). */
function reload(t: OutlineTree): OutlineTree {
  const w = serializeOutline(t);
  return buildOutline(
    w.acts,
    w.chapters,
    w.order.map((s) => scene(s.title, w.sceneChapter.get(s.title) || undefined, w.sceneAct.get(s.title) || undefined))
  );
}

describe("edits that move nothing keep the manuscript order (#102)", () => {
  const ALL = ["Pro", "s1", "s2", "s3", "s4"];
  const stay: Array<[string, OutlineOp]> = [
    ["renaming the last chapter", opRenameChapter("c3", "Finale")],
    ["renaming the prologue itself", opRenameChapter("p", "Before")],
    ["renaming an act", opRenameAct("a2", "Part Two")],
    ["setting a word target", opSetChapterTarget("c1", 3000)],
    ["adding an act", opAddAct({ id: "a3", title: "Act III", chapters: [] })],
    ["adding a chapter to the first act", opAddChapter({ id: "n", title: "New", scenes: [] }, "a1")],
    ["adding a chapter outside the acts", opAddChapter({ id: "n", title: "Epilogue", scenes: [] }, null)],
    ["deleting an act", opDeleteAct("a1")],
    ["deleting a chapter", opDeleteChapter("c1")],
    ["taking a chapter out of its act", opMoveChapter("c1", null)],
  ];
  for (const [name, op] of stay) {
    it(name, () => {
      expect(order(op(book()))).toEqual(ALL);
      expect(order(reload(op(book())))).toEqual(ALL);
    });
  }

  it("renaming keeps the chapter list in the index in order too", () => {
    expect(chapterOrder(opRenameChapter("c3", "Finale")(book()))).toEqual(["Prologue", "One", "Two", "Finale"]);
  });

  it("an unassigned scene in the middle of the book stays there", () => {
    const t = buildOutline(ACTS, CHAPTERS.slice(1), [SCENES[1], scene("Interlude"), ...SCENES.slice(2)]);
    expect(order(opRenameChapter("c3", "Finale")(t))).toEqual(["s1", "Interlude", "s2", "s3", "s4"]);
  });

  it("an unassigned opener stays first in a book without acts", () => {
    const t = buildOutline([], [], [scene("Epigraph"), scene("s1", "One"), scene("s2", "Two")]);
    expect(order(opSetChapterTarget("c:Two", 1000)(t))).toEqual(["Epigraph", "s1", "s2"]);
  });

  it("an act-less chapter between two chapters of one act stays there", () => {
    const t = buildOutline(ACTS, undefined, [
      scene("s1", "One", "Act I"),
      scene("mid", "Interlude"),
      scene("s2", "Two", "Act I"),
      scene("s3", "Three", "Act II"),
    ]);
    expect(order(opRenameChapter("c:Three", "Finale")(t))).toEqual(["s1", "mid", "s2", "s3"]);
  });

  it("a reorder made elsewhere (Home, Longform) isn't undone by the next outline edit", () => {
    // Act II's chapter was dragged to the front in Home; the acts list still says I, II.
    const t = buildOutline(ACTS, CHAPTERS, [SCENES[4], ...SCENES.slice(0, 4)]);
    expect(order(opSetChapterTarget("c1", 3000)(t))).toEqual(["s4", "Pro", "s1", "s2", "s3"]);
  });
});

describe("moves reposition only what moved (#102)", () => {
  it("moving a scene to another chapter leaves the prologue first", () => {
    expect(order(opMoveScene("s4", "c1")(book()))).toEqual(["Pro", "s1", "s4", "s2", "s3"]);
  });

  it("moving a chapter to another act leaves the prologue first", () => {
    expect(order(opMoveChapter("c1", "a2")(book()))).toEqual(["Pro", "s2", "s3", "s4", "s1"]);
  });

  it("moving an act leaves the prologue first", () => {
    expect(order(opMoveAct("a2", "a1")(book()))).toEqual(["Pro", "s2", "s3", "s4", "s1"]);
  });

  it("dropping something on itself moves nothing", () => {
    for (const op of [
      opMoveChapter("c2", "a2", "c2", true),
      opMoveScene("s2", "c2", "s2", true),
      opMoveAct("a1", "a1", true),
    ]) {
      expect(sameOutline(op(book()), book())).toBe(true);
    }
  });
});

describe("chapters next to an unassigned scene", () => {
  it("a move that leaves the chapters in order leaves the scene between them alone", () => {
    const t = buildOutline([], undefined, [scene("s1", "One"), scene("u"), scene("s2", "Two")]);
    expect(opMoveChapter("c:Two", null, "c:One", true)(t).reading).toEqual(t.reading);
  });
});

describe("a new scene's place in an empty chapter", () => {
  it("an empty chapter keeps the place it was given, and its first scene goes there", () => {
    const planned = CHAPTERS.map((c) => (c.id === "c2" ? { id: "c2", title: "Two", actId: "a2" } : c));
    const t = buildOutline(ACTS, planned, [SCENES[0], SCENES[1], SCENES[4]]);
    expect(t.acts[1].chapters.map((c) => c.title)).toEqual(["Two", "Three"]);
    expect(sceneSlotForChapter(t, "c2")).toBe("s1");
  });
});

describe("chapters outside the acts can be put back (#102)", () => {
  /** The order the bug left behind: the prologue last. */
  const damaged = (): OutlineTree =>
    buildOutline(ACTS, [...CHAPTERS.slice(1), CHAPTERS[0]], [...SCENES.slice(1), SCENES[0]]);
  const drawn = (t: OutlineTree) =>
    topLevel(t).map((p) => (p.kind === "act" ? p.act.title : p.chapters.map((c) => c.title)));

  it("the outline shows an act-less chapter where it reads", () => {
    expect(drawn(book())).toEqual([["Prologue"], "Act I", "Act II"]);
    expect(drawn(damaged())).toEqual(["Act I", "Act II", ["Prologue"]]);
  });

  it("dropped above the first act, the prologue goes first and stays outside it", () => {
    const t = reload(opMoveChapterOutside("p", "a1")(damaged()));
    expect(order(t)).toEqual(["Pro", "s1", "s2", "s3", "s4"]);
    expect(drawn(t)).toEqual([["Prologue"], "Act I", "Act II"]);
  });

  it("dropped between two acts, it reads and shows between them", () => {
    const t = reload(opMoveChapterOutside("p", "a2")(damaged()));
    expect(order(t)).toEqual(["s1", "Pro", "s2", "s3", "s4"]);
    expect(drawn(t)).toEqual(["Act I", ["Prologue"], "Act II"]);
  });

  it("dropped after the last act, it goes last, ahead of the unassigned scenes", () => {
    const t = buildOutline(ACTS, CHAPTERS, [...SCENES, scene("Notes")]);
    expect(order(reload(opMoveChapterOutside("p", null)(t)))).toEqual(["s1", "s2", "s3", "s4", "Pro", "Notes"]);
  });

  it("an empty prologue stays where it's dropped, and its first scene opens the book", () => {
    const t = buildOutline(ACTS, [...CHAPTERS.slice(1), { id: "p", title: "Prologue" }], SCENES.slice(1));
    expect(drawn(t)).toEqual(["Act I", "Act II", ["Prologue"]]);
    const moved = reload(opMoveChapterOutside("p", "a1")(t));
    expect(drawn(moved)).toEqual([["Prologue"], "Act I", "Act II"]);
    expect(sceneSlotForChapter(moved, "p")).toBeNull();
  });
});

describe("assigning acts to a book written without them", () => {
  it("chapters keep their place as they go into new, empty acts", () => {
    const names = ["One", "Two", "Three", "Four"];
    let t = buildOutline(undefined, undefined, names.map((n) => scene(`s-${n}`, n)));
    const steps: OutlineOp[] = [
      opAddAct({ id: "a1", title: "Act I", chapters: [] }),
      opAddAct({ id: "a2", title: "Act II", chapters: [] }),
      opMoveChapter("c:Three", "a2"),
      opMoveChapter("c:One", "a1"),
    ];
    for (const op of steps) t = reload(op(t));
    expect(order(t)).toEqual(names.map((n) => `s-${n}`));
    expect(t.acts.map((a) => a.chapters.map((c) => c.title))).toEqual([["One"], ["Three"]]);
  });
});

describe("random books and edits", () => {
  /** Deterministic PRNG (mulberry32), so a failure reproduces from its seed. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  function randomBook(rand: () => number): { tree: OutlineTree; scenes: SceneIn[] } {
    const int = (n: number) => Math.floor(rand() * n);
    const acts = Array.from({ length: int(4) }, (_, i) => ({ id: `a${i}`, title: `Act ${i}` }));
    const chapters: StructureGroup[] = [];
    const scenes: SceneIn[] = [];
    for (let i = 0, n = int(9); i < n; i++) {
      if (rand() < 0.2) scenes.push(scene(`u${i}`));
      const act = acts.length > 0 && rand() < 0.7 ? acts[int(acts.length)] : undefined;
      const title = rand() < 0.3 ? "Alice" : `Ch ${i}`; // names may repeat (#58)
      const count = rand() < 0.25 ? 0 : 1 + int(3);
      const own = Array.from({ length: count }, (_, k) => scene(`s${i}.${k}`, title, act?.title));
      scenes.push(...own);
      if (count > 0 && rand() < 0.2) continue; // a chapter the config doesn't list
      chapters.push({
        id: `c${i}`,
        title,
        ...(act ? { actId: act.id } : {}),
        ...(own[0] ? { firstScene: own[0].title } : {}),
      });
    }
    if (rand() < 0.3) chapters.sort(() => rand() - 0.5); // config out of step with the manuscript
    return { tree: buildOutline(acts, chapters, scenes), scenes };
  }

  const chaptersIn = (t: OutlineTree) => [...t.acts.flatMap((a) => a.chapters), ...t.looseChapters];

  /** A random edit, with the scenes it may reposition. */
  function randomEdit(t: OutlineTree, rand: () => number): { name: string; op: OutlineOp; moves: Set<string> } {
    const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(rand() * list.length)];
    const chapter = pick(chaptersIn(t));
    const act = pick(t.acts);
    const all = readingBlocks(t).flatMap((b) => (b.kind === "scene" ? [b.scene] : b.chapter.scenes));
    const s = pick(all);
    const after = rand() < 0.5;
    const own = new Set(chapter?.scenes.map((x) => x.title));
    const none = new Set<string>();
    const edits: Array<{ name: string; op: OutlineOp; moves: Set<string> }> = [
      { name: "add act", op: opAddAct({ id: "new-a", title: "New act", chapters: [] }), moves: none },
      { name: "add chapter", op: opAddChapter({ id: "new-c", title: "New", scenes: [] }, act?.id ?? null), moves: none },
    ];
    if (chapter) {
      const target = rand() < 0.3 ? null : act ?? null;
      const siblings = target ? target.chapters : t.looseChapters;
      const anchor = rand() < 0.6 ? pick(siblings)?.id ?? null : null;
      edits.push(
        { name: "rename", op: opRenameChapter(chapter.id, "Renamed"), moves: none },
        { name: "target", op: opSetChapterTarget(chapter.id, 1234), moves: none },
        { name: "delete chapter", op: opDeleteChapter(chapter.id), moves: none },
        { name: "leave act", op: opMoveChapter(chapter.id, null), moves: none },
        { name: `move chapter ${chapter.id}>${target?.id}/${anchor}/${after}`, op: opMoveChapter(chapter.id, target?.id ?? null, anchor, after), moves: own },
        { name: `chapter outside ${chapter.id}>${act?.id}`, op: opMoveChapterOutside(chapter.id, act?.id ?? null), moves: own }
      );
    }
    if (act) {
      const blocks = readingBlocks(t);
      const mine = blocks.flatMap((b, i) => (b.kind === "chapter" && b.act === act ? [i] : []));
      const span = blocks.slice(mine[0] ?? 0, (mine[mine.length - 1] ?? -1) + 1);
      const travels = span.filter((b) => b.kind === "scene" || b.act === act || b.act === null);
      const anchor = rand() < 0.7 ? pick(t.acts)?.id ?? null : null;
      edits.push(
        { name: "delete act", op: opDeleteAct(act.id), moves: none },
        {
          name: `move act ${act.id}>${anchor}/${after}`,
          op: opMoveAct(act.id, anchor, after),
          moves: new Set(travels.flatMap((b) => (b.kind === "scene" ? [b.scene.title] : b.chapter.scenes.map((x) => x.title)))),
        }
      );
    }
    if (s) {
      const into = rand() < 0.2 ? null : chapter ?? null;
      const anchor = rand() < 0.5 ? pick(into ? into.scenes : t.unassignedScenes)?.title ?? null : null;
      edits.push({ name: `move scene ${s.title}>${into?.id}/${anchor}/${after}`, op: opMoveScene(s.title, into?.id ?? null, anchor, after), moves: new Set([s.title]) });
    }
    return pick(edits)!;
  }

  it("lose nothing, move only what was moved, and land after a save", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const rand = rng(seed);
      const { tree, scenes } = randomBook(rand);
      expect(order(tree), `seed ${seed}: untouched`).toEqual(scenes.map((s) => s.title));
      expect(sameOutline(reload(tree), tree), `seed ${seed}: untouched reload`).toBe(true);

      let t = tree;
      for (let step = 0; step < 4; step++) {
        const { name, op, moves } = randomEdit(t, rand);
        const at = `seed ${seed} step ${step}: ${name}`;
        const next = op(t);
        const before = order(t);
        const now = order(next);
        expect([...now].sort(), `${at}: same scenes`).toEqual([...before].sort());
        expect(now.filter((x) => !moves.has(x)), `${at}: the rest keeps its order`).toEqual(before.filter((x) => !moves.has(x)));
        expect(sameOutline(op(next), next), `${at}: idempotent`).toBe(true);
        const saved = reload(next);
        expect(sameOutline(saved, next), `${at}: survives a save`).toBe(true);
        expect(sameOutline(op(saved), saved), `${at}: reads as landed`).toBe(true);
        t = saved;
      }
    }
  });
});

describe("the other views follow the reading order", () => {
  const items: BoardItem[] = SCENES.map((s) => ({ title: s.title, path: s.path as string }));

  it("Board: the prologue's column comes first, and a card from it enters an act at its start", () => {
    expect(buildOutlineColumns(book(), "chapter", items).map((c) => c.label)).toEqual([
      "Prologue",
      "One",
      "Two",
      "Three",
      expect.any(String), // the no-chapter column
    ]);
    expect(resolveActDrop(book(), "Pro", "a2")).toEqual({ kind: "move", chapterId: "c2" });
    expect(resolveActDrop(book(), "s4", "a1")).toEqual({ kind: "move", chapterId: "c1" });
  });

  it("Plot grid: the prologue's row comes before the first act", () => {
    const grid = buildPlotGrid(
      SCENES.map((s) => ({ title: s.title, path: s.path as string, chapter: s.chapter, act: s.act })),
      undefined,
      CHAPTERS,
      ACTS
    );
    expect(grid.groups.map((g) => [g.title, g.rows.map((r) => r.label)])).toEqual([
      ["", ["Prologue"]],
      ["Act I", ["One"]],
      ["Act II", ["Two", "Three"]],
    ]);
  });
});
