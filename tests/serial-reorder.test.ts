/**
 * Reordering a serial's chapters without its arcs coming along: the places on
 * the runway, the arc anchors after a move, and the index write that does both.
 */
import { describe, expect, it } from "vitest";
import { persistOutline, persistUnitMove, updateScenes } from "../src/projects/index-writer";
import { buildOutline, moveBlock, serializeOutline } from "../src/outliner/outline";
import { opMoveAct, opMoveChapter, opMoveScene } from "../src/outliner/outline-ops";
import { Arc, arcRanges, parseArcs, passArcAnchors } from "../src/serial/arcs";
import { IntoArc, Slot, dropSlot, firstOpen, settleArcs, stepSlot, unitMove } from "../src/serial/reorder";
import { UnitRelease, releaseUnits, unitReleases } from "../src/serial/units";
import { FakeApp } from "./fakes/fake-app";

interface S {
  title: string;
  chapter?: string;
  act?: string;
  inactive?: boolean;
}
const list = (names: string): S[] => names.split(" ").map((title) => ({ title }));
const ARCS: Arc[] = [
  { id: "1", title: "One", firstScene: "A1" },
  { id: "2", title: "Two", firstScene: "B1" },
  { id: "3", title: "Three", firstScene: "C1" },
];

/** `One: A1 A2 | Two: B1` as the arcs lie over the scenes; planned arcs last. */
function show(scenes: readonly S[], arcs: unknown): string {
  const units = releaseUnits(scenes, undefined);
  const l = arcRanges(units, scenes.map((s) => s.title), parseArcs(arcs));
  const groups = l.groups.map((g) => `${g.arc?.title ?? "-"}: ${units.slice(g.start, g.end).map((u) => u.title).join(" ")}`);
  return [...groups, ...l.planned.map((a) => `(${a.title})`), ...l.missing.map((a) => `!${a.title}`)].join(" | ");
}

const settleOver = (arcs: unknown, before: readonly S[], after: readonly S[], moved: string[], into?: IntoArc) =>
  settleArcs(arcs, { scenes: before, chapters: undefined }, { scenes: after, chapters: undefined }, moved, into);

/** What the Tree and Home do: a new order plus the scenes that were moved. */
function settle(before: string, after: string, moved: string, arcs: Arc[] = ARCS): string {
  const a = list(after);
  return show(a, settleOver(arcs, list(before), a, moved.split(" ")) ?? arcs);
}

describe("arcs stay put when the Tree or Home moves a chapter", () => {
  const BOOK = "A1 A2 A3 B1 B2 B3 C1 C2";

  it("an arc's first chapter leaves it to the next one", () => {
    expect(settle(BOOK, "A1 B1 A2 A3 B2 B3 C1 C2", "B1")).toBe("One: A1 B1 A2 A3 | Two: B2 B3 | Three: C1 C2");
    expect(settle(BOOK, "A1 A2 A3 B2 B1 B3 C1 C2", "B1")).toBe("One: A1 A2 A3 | Two: B2 B1 B3 | Three: C1 C2");
    expect(settle(BOOK, "A1 A2 A3 B2 B3 C1 C2 B1", "B1")).toBe("One: A1 A2 A3 | Two: B2 B3 | Three: C1 C2 B1");
  });

  it("which of two swapped chapters moved decides where the arc starts", () => {
    const swapped = "A1 A2 B1 A3 B2 B3 C1 C2";
    expect(settle(BOOK, swapped, "B1")).toBe("One: A1 A2 B1 A3 | Two: B2 B3 | Three: C1 C2");
    expect(settle(BOOK, swapped, "A3")).toBe("One: A1 A2 | Two: B1 A3 B2 B3 | Three: C1 C2");
  });

  it("a chapter dropped at the front of its own arc stays in it", () => {
    expect(settle(BOOK, "A1 A2 A3 B3 B1 B2 C1 C2", "B3")).toBe("One: A1 A2 A3 | Two: B3 B1 B2 | Three: C1 C2");
    expect(settle(BOOK, "A3 A1 A2 B1 B2 B3 C1 C2", "A3")).toBe("One: A3 A1 A2 | Two: B1 B2 B3 | Three: C1 C2");
    // One from elsewhere joins the arc before.
    expect(settle(BOOK, "A1 A2 A3 C2 B1 B2 B3 C1", "C2")).toBe("One: A1 A2 A3 C2 | Two: B1 B2 B3 | Three: C1");
  });

  it("an arc moved whole keeps its chapters between arcs, and is planned inside another", () => {
    const one = "A1 A2 B1 C1 C2";
    expect(settle(one, "A1 A2 C1 C2 B1", "B1")).toBe("One: A1 A2 | Three: C1 C2 | Two: B1");
    expect(settle(one, "B1 A1 A2 C1 C2", "B1")).toBe("Two: B1 | One: A1 A2 | Three: C1 C2");
    expect(settle(one, "A1 B1 A2 C1 C2", "B1")).toBe("One: A1 B1 A2 | Three: C1 C2 | (Two)");
    // Two whole arcs as one block.
    expect(settle(BOOK, "B1 B2 B3 C1 C2 A1 A2 A3", "B1 B2 B3 C1 C2")).toBe("Two: B1 B2 B3 | Three: C1 C2 | One: A1 A2 A3");
  });

  it("no move, no arcs, or a missing anchor: nothing to write", () => {
    expect(settleOver(ARCS, list(BOOK), list(BOOK), ["B1"])).toBeNull();
    expect(settleOver(ARCS, list("A1 B1"), list("B1 A1"), [])).toBeNull();
    expect(settleOver(undefined, list("A1 B1"), list("B1 A1"), ["B1"])).toBeNull();
    const gone = [{ id: "9", title: "Nine", firstScene: "Zed" }];
    expect(settleOver(gone, list("A1 B1"), list("B1 A1"), ["B1"])).toBeNull();
  });

  it("keeps fields and entries it doesn't know", () => {
    const stored = [{ id: "2", title: "Two", firstScene: "B1", later: 1 }, "junk", null];
    expect(settleOver(stored, list("A1 B1 B2"), list("B1 A1 B2"), ["B1"])).toEqual([
      { id: "2", title: "Two", firstScene: "B2", later: 1 },
      "junk",
      null,
    ]);
  });
});

describe("an arc with no chapters left never takes the next arc's", () => {
  it("deleting its only chapter", () => {
    const before = list("A1 B1 C1 C2");
    expect(show(list("A1 C1 C2"), passArcAnchors(ARCS, before, "B1"))).toBe("One: A1 | Three: C1 C2 | (Two)");
  });

  it("archiving its only chapter, and back", () => {
    const scenes = list("A1 B1 C1 C2");
    scenes[1].inactive = true;
    expect(show(scenes, ARCS)).toBe("One: A1 | Three: C1 C2 | (Two)");
    // Two emptied arcs in a row: the nearer one keeps the chapter after them.
    const both = list("A1 B1 C1 D1");
    both[1].inactive = both[2].inactive = true;
    expect(show(both, ARCS)).toBe("One: A1 | Three: D1 | (Two)");
    expect(show(list("A1 B1 C1 C2"), ARCS)).toBe("One: A1 | Two: B1 | Three: C1 C2");
  });
});

/** Releases for `scenes`, the first `posted` units posted. */
function releases(scenes: readonly S[], posted: number, partly = -1): UnitRelease[] {
  const units = releaseUnits(scenes, undefined);
  const unitAt = new Map(units.flatMap((u, n) => u.indices.map((i) => [i, n] as const)));
  return unitReleases(
    units,
    (i) => {
      const n = unitAt.get(i)!;
      const up = n < posted || (n === partly && units[n].indices[0] === i);
      return { posted: up ? "2026-12-01" : null, status: "draft", words: 0 };
    },
    "written"
  );
}

describe("places on the runway", () => {
  const scenes = list("A1 A2 B1 B2");
  const titles = scenes.map((s) => s.title);
  const units = releaseUnits(scenes, undefined);
  const { groups } = arcRanges(units, titles, ARCS.slice(0, 2));
  const go = (from: number, slot: Slot | null) => slot && unitMove(units, titles, from, slot);

  it("the seam between two arcs is two places", () => {
    expect(go(0, dropSlot(groups, 1, true, 0))).toEqual({ scene: "A1", target: "A2", after: true, into: { arc: "1", first: false } });
    expect(go(0, dropSlot(groups, 2, false, 0))).toEqual({ scene: "A1", target: "B1", after: false, into: { arc: "2", first: true } });
  });

  it("Move up and Move down stop at both of them", () => {
    expect(go(2, stepSlot(groups, 2, false, 0))).toEqual({ scene: "B1", target: "A2", after: true, into: { arc: "1", first: false } });
    expect(go(1, stepSlot(groups, 1, true, 0))).toEqual({ scene: "A2", target: "B1", after: false, into: { arc: "2", first: true } });
    expect(stepSlot(groups, 0, false, 0)).toBeNull();
    expect(stepSlot(groups, 3, true, 0)).toBeNull();
  });

  it("dropping a chapter where it is does nothing", () => {
    expect(go(1, dropSlot(groups, 1, false, 0))).toBeNull();
    expect(go(1, dropSlot(groups, 1, true, 0))).toBeNull();
    expect(go(1, dropSlot(groups, 0, true, 0))).toBeNull();
  });

  it("nothing goes ahead of what readers have seen, a partly posted chapter included", () => {
    expect(firstOpen(releases(scenes, 2))).toBe(2);
    const multi: S[] = [{ title: "a", chapter: "X" }, { title: "b", chapter: "X" }, { title: "c", chapter: "Y" }, { title: "d", chapter: "Y" }, { title: "e" }];
    expect(firstOpen(releases(multi, 1, 1))).toBe(2);
    expect(dropSlot(groups, 0, true, 2)).toBeNull();
    // Anywhere on the last posted chapter = right after it, at the end of its arc.
    expect(dropSlot(groups, 1, false, 2)).toEqual({ group: groups[0], at: 2 });
    expect(stepSlot(groups, 2, false, 2)).toEqual({ group: groups[0], at: 2 });
    expect(stepSlot(groups, 2, false, 3)).toBeNull();
    // A skipped chapter above the line can only go down past it.
    expect(stepSlot(groups, 0, true, 3)).toEqual({ group: groups[1], at: 3 });
    expect(stepSlot(groups, 0, false, 3)).toBeNull();
  });
});

const INDEX = "Serial/Serial.md";
function serial(scenes: readonly S[], arcs: Arc[], more = ""): FakeApp {
  const yaml = arcs.map((a) => `    - id: "${a.id}"\n      title: ${a.title}\n${a.firstScene ? `      firstScene: ${a.firstScene}\n` : ""}`).join("");
  return new FakeApp({
    [INDEX]:
      `---\nlongform:\n  format: scenes\n  title: Serial\n  sceneFolder: /\n  scenes:\n${scenes.map((s) => `    - ${s.title}\n`).join("")}` +
      `inkswell:\n  form: serial\n${arcs.length ? `  arcs:\n${yaml}` : ""}${more}---\nBody.\n`,
  });
}
const fm = (app: FakeApp) =>
  app.metadataCache.getFileCache(app.file(INDEX) as never)?.frontmatter as unknown as {
    longform: { scenes: string[] };
    inkswell: Record<string, unknown> & { arcs: Arc[]; chapters?: { title: string; actId?: string }[] };
  };

describe("persistUnitMove", () => {
  it("reorders and settles the arcs in one write, adding no keys to a serial without chapters", async () => {
    const scenes = list("A1 A2 B1 B2");
    const app = serial(scenes, ARCS.slice(0, 2));
    await persistUnitMove(app.asApp(), app.file(INDEX), { scene: "B1", target: "A1", after: true, into: { arc: "1", first: false } }, () => ({}));
    expect(fm(app).longform.scenes).toEqual(["A1", "B1", "A2", "B2"]);
    expect(show(list("A1 B1 A2 B2"), fm(app).inkswell.arcs)).toBe("One: A1 B1 A2 | Two: B2");
    expect(Object.keys(fm(app).inkswell)).toEqual(["form", "arcs"]);
  });

  it("two moves from the same screen both land; repeating one changes nothing", async () => {
    const app = serial(list("A1 A2 B1 B2"), ARCS.slice(0, 2));
    const file = app.file(INDEX);
    const down = { scene: "A1", target: "A2", after: true, into: { arc: "1", first: false } };
    await Promise.all([
      persistUnitMove(app.asApp(), file, down, () => ({})),
      persistUnitMove(app.asApp(), file, { scene: "B2", target: "B1", after: false, into: { arc: "2", first: true } }, () => ({})),
      persistUnitMove(app.asApp(), file, down, () => ({})),
    ]);
    expect(show(list(fm(app).longform.scenes.join(" ")), fm(app).inkswell.arcs)).toBe("One: A2 A1 | Two: B2 B1");
  });

  it("does nothing when the chapter or its neighbour is gone", async () => {
    const app = serial(list("A1 A2 B1"), ARCS.slice(0, 2));
    const before = JSON.stringify(fm(app));
    for (const [scene, target] of [["Zed", "A1"], ["B1", "Zed"]]) {
      await persistUnitMove(app.asApp(), app.file(INDEX), { scene, target, after: true, into: { arc: "1", first: false } }, () => ({}));
    }
    expect(JSON.stringify(fm(app))).toBe(before);
  });

  it("moves a chapter with all its scenes; between two acts it keeps its own, inside one it joins", async () => {
    const strings: Record<string, { chapter: string; act?: string }> = {
      a: { chapter: "One", act: "I" },
      b: { chapter: "One", act: "I" },
      c: { chapter: "Two", act: "I" },
      d: { chapter: "Three", act: "II" },
      e: { chapter: "Four", act: "II" },
      f: { chapter: "Interlude" },
    };
    const move = async (scene: string, target: string, after: boolean) => {
      const app = serial(list("a b c d e f"), []);
      const acts = await persistUnitMove(app.asApp(), app.file(INDEX), { scene, target, after, into: { arc: null, first: false } }, (s) => strings[s] ?? {});
      return [fm(app).longform.scenes.join(""), Object.fromEntries(acts)];
    };
    expect(await move("a", "d", true)).toEqual(["cdabef", { a: "II", b: "II" }]);
    expect(await move("e", "c", true)).toEqual(["abcedf", {}]);
    expect(await move("a", "c", true)).toEqual(["cabdef", {}]);
    expect(await move("a", "e", true)).toEqual(["cdeabf", { a: "II", b: "II" }]);
    // One outside the acts stays outside between them, and joins the act it's put inside.
    expect(await move("f", "c", true)).toEqual(["abcfde", {}]);
    expect(await move("f", "d", true)).toEqual(["abcdfe", { f: "II" }]);
  });
});

/** Small repeatable random numbers. */
function random(seed: number): (n: number) => number {
  let x = seed * 2654435761 + 1;
  return (n) => {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((x ^ (x >>> 13)) >>> 0) % n;
  };
}

/** A serial with some archived scenes, some multi-scene chapters and a few arcs (one may be planned). */
function anySerial(pick: (n: number) => number): { scenes: S[]; arcs: Arc[] } {
  const scenes: S[] = [];
  for (let c = 0, n = 2 + pick(8); c < n; c++) {
    const multi = pick(3) === 0;
    for (let k = 0, m = multi ? 1 + pick(3) : 1; k < m; k++) {
      scenes.push({ title: `s${scenes.length}`, ...(multi ? { chapter: `Ch ${c}` } : {}), ...(pick(6) === 0 ? { inactive: true } : {}) });
    }
  }
  const starts = scenes.filter(() => pick(4) === 0).map((s) => s.title);
  const arcs: Arc[] = starts.map((firstScene, i) => ({ id: `${i}`, title: `Arc ${i}`, firstScene }));
  if (pick(3) === 0) arcs.push({ id: "p", title: "Planned" });
  arcs.sort(() => pick(3) - 1);
  return { scenes, arcs };
}

function layout(scenes: readonly S[], arcs: unknown) {
  const units = releaseUnits(scenes, undefined);
  const l = arcRanges(units, scenes.map((s) => s.title), parseArcs(arcs));
  return { units, l, rows: l.groups.map((g) => ({ arc: g.arc?.id ?? null, chapters: units.slice(g.start, g.end).map((u) => scenes[u.indices[0]].title) })) };
}

describe("random serials", () => {
  it("Runway: the chapter ends up exactly where it was put, and nothing else changes arc", () => {
    let moves = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const pick = random(seed);
      const { scenes, arcs } = anySerial(pick);
      const { units, l, rows } = layout(scenes, arcs);
      if (units.length < 2) continue;
      const from = pick(units.length);
      const slots = l.groups.flatMap((group) => Array.from({ length: group.end - group.start + 1 }, (_, k) => ({ group, at: group.start + k })));
      const slot = slots[pick(slots.length)];
      const move = unitMove(units, scenes.map((s) => s.title), from, slot);
      if (!move) continue;
      moves++;

      // The same move on plain lists.
      const g = l.groups.indexOf(slot.group);
      const want = rows.map((r) => ({ ...r, chapters: [...r.chapters] }));
      want[g].chapters.splice(slot.at - slot.group.start, 0, "HERE");
      const expected = want
        .map((r) => ({ arc: r.arc, chapters: r.chapters.filter((x) => x !== move.scene).map((x) => (x === "HERE" ? move.scene : x)) }))
        .filter((r) => r.chapters.length > 0);

      const of = new Map(scenes.map((s) => [s.title, s]));
      const tree = buildOutline(undefined, undefined, scenes.map((s) => ({ title: s.title, path: null, indent: 0, chapter: s.chapter })));
      const next = moveBlock(tree, move.scene, move.target, move.after);
      const after = next === tree ? scenes : serializeOutline(next).order.map((s) => of.get(s.title)!);
      const moved = units[from].kind === "chapter" ? scenes.filter((s) => s.chapter === units[from].title).map((s) => s.title) : [move.scene];
      const settled = settleOver(arcs, scenes, after, moved, move.into) ?? arcs;
      expect({ seed, rows: layout(after, settled).rows }).toEqual({ seed, rows: expected });
      expect(after).toHaveLength(scenes.length);
    }
    expect(moves).toBeGreaterThan(1500);
  });

  it("Tree and Home: no scene but the moved one changes arc, even when a chapter is split or grows", () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const pick = random(seed);
      const { scenes, arcs } = anySerial(pick);
      const after = [...scenes];
      const [moved] = after.splice(pick(scenes.length), 1);
      after.splice(pick(after.length + 1), 0, moved);
      const settled = settleOver(arcs, scenes, after, [moved.title]) ?? arcs;
      const arcOf = (over: readonly S[], a: unknown) => {
        const { units, l } = layout(over, a);
        return Object.fromEntries(
          l.groups.flatMap((g) => units.slice(g.start, g.end).flatMap((u) => u.indices.map((i) => [over[i].title, g.arc?.id ?? null] as const)))
            .filter(([title]) => title !== moved.title)
        );
      };
      expect({ seed, arcs: arcOf(after, settled) }).toEqual({ seed, arcs: arcOf(scenes, arcs) });
    }
  });
});

describe("the other places that reorder", () => {
  const order = (app: FakeApp) => list(fm(app).longform.scenes.join(" "));

  it("Home names the scene it moved", async () => {
    const app = serial(list("A1 A2 B1 B2"), ARCS.slice(0, 2));
    await updateScenes(
      app.asApp(),
      app.file(INDEX),
      (s) => [s[0], s[2], s[1], s[3]],
      undefined,
      { moved: (before) => [before[2].title], facts: () => ({}) }
    );
    expect(show(order(app), fm(app).inkswell.arcs)).toBe("One: A1 B1 A2 | Two: B2");
  });

  it("the Tree's operations name theirs: a scene, a chapter's scenes, an act with what reads inside it", async () => {
    const tree = buildOutline(
      [{ id: "i", title: "I" }, { id: "ii", title: "II" }],
      [
        { id: "c1", title: "One", actId: "i", firstScene: "a" },
        { id: "x", title: "Interlude", firstScene: "x" },
        { id: "c2", title: "Two", actId: "i", firstScene: "c" },
        { id: "c3", title: "Three", actId: "ii", firstScene: "d" },
      ],
      [["a", "One"], ["b", "One"], ["x", "Interlude"], ["c", "Two"], ["d", "Three"]].map(([title, chapter]) => ({ title, chapter, path: null, indent: 0 }))
    );
    expect(opMoveScene("b", "c3").moved?.(tree)).toEqual(["b"]);
    expect(opMoveChapter("c1", "ii").moved?.(tree)).toEqual(["a", "b"]);
    const act = opMoveAct("i", null);
    expect(act.moved?.(tree)).toEqual(["a", "b", "x", "c"]);

    const app = serial(list("a b x c d"), [{ id: "1", title: "One", firstScene: "a" }, { id: "2", title: "Two", firstScene: "d" }]);
    const chapterOf: Record<string, string> = { a: "One", b: "One", x: "Interlude", c: "Two", d: "Three" };
    const w = serializeOutline(act(tree));
    await persistOutline(app.asApp(), app.file(INDEX), w, {
      moved: act.moved?.(tree) ?? [],
      facts: (title) => ({ chapter: chapterOf[title] }),
      sceneChapter: w.sceneChapter,
    });
    expect(show(order(app), fm(app).inkswell.arcs)).toBe("Two: d | One: a b x c");
  });
});
