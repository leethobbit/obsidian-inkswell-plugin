/**
 * The Revision log redraws only the groups that changed (revision-list.ts): a
 * group's element is kept while its signature is equal, so the signature must
 * change with anything a row shows or acts on, and the placements must turn
 * the elements' order into the list's order with as few moves as possible.
 */
import { describe, expect, it } from "vitest";
import {
  bookSignature,
  groupSignature,
  placements,
  planGroups,
  uniqueKeys,
} from "../src/revisions/revision-list";
import type { RevisionGroup } from "../src/revisions/revision-work";
import type { GapHit } from "../src/lib/placeholders";
import type { RevisionDecision } from "../src/revisions/types";

const hit = (from: number, token = "[TODO: x]"): GapHit => ({
  from,
  to: from + token.length,
  kind: "todo",
  line: 1,
  excerpt: token,
  token,
});
const decision = (over: Partial<RevisionDecision> = {}): RevisionDecision => ({
  id: "d1",
  text: "Mara knew Coll",
  scene: "One",
  status: "pending",
  created: "2026-01-01",
  ...over,
});
const group = (over: Partial<RevisionGroup> = {}): RevisionGroup => ({
  key: "B/One.md",
  title: "One",
  path: "B/One.md",
  isCurrent: false,
  todos: [hit(4)],
  decisions: [decision()],
  ...over,
});

/** Apply placements the way the panel does (insertBefore on a list). */
function apply(onScreen: string[], desired: string[]): string[] {
  const list = [...onScreen];
  for (const p of placements(onScreen, desired)) {
    const from = list.indexOf(p.key);
    if (from >= 0) list.splice(from, 1);
    const at = p.before === null ? list.length : list.indexOf(p.before);
    list.splice(at, 0, p.key);
  }
  return list;
}

describe("groupSignature", () => {
  it("is equal for an equal group, even a fresh copy", () => {
    expect(groupSignature(group())).toBe(groupSignature(group()));
  });

  it("changes with everything a row shows or acts on", () => {
    const base = groupSignature(group());
    expect(groupSignature(group({ isCurrent: true }))).not.toBe(base);
    expect(groupSignature(group({ title: "One (renamed)" }))).not.toBe(base);
    // A marker that moved: its row would jump to, and move, the old offset.
    expect(groupSignature(group({ todos: [hit(9)] }))).not.toBe(base);
    expect(groupSignature(group({ todos: [hit(4, "[TODO: y]")] }))).not.toBe(base);
    expect(groupSignature(group({ todos: [] }))).not.toBe(base);
    expect(groupSignature(group({ decisions: [decision({ status: "applied" })] }))).not.toBe(base);
    expect(groupSignature(group({ decisions: [decision({ text: "Coll knew Mara" })] }))).not.toBe(base);
    expect(groupSignature(group({ decisions: [decision({ type: "rewrite" })] }))).not.toBe(base);
    expect(groupSignature(group({ decisions: [decision({ priority: "high" })] }))).not.toBe(base);
  });
});

describe("bookSignature", () => {
  const book = (scenes: [string, string | null][]) => ({
    vaultPath: "B/B.md",
    scenes: scenes.map(([title, path]) => ({ title, path })),
  });
  const base = bookSignature(book([["One", "B/One.md"], ["Two", "B/Two.md"]]));

  it("is equal for another copy of the same book", () => {
    expect(bookSignature(book([["One", "B/One.md"], ["Two", "B/Two.md"]]))).toBe(base);
  });

  it("changes when a scene is renamed, added, removed or moved, or the index moves", () => {
    expect(bookSignature(book([["Uno", "B/One.md"], ["Two", "B/Two.md"]]))).not.toBe(base);
    expect(bookSignature(book([["One", "B/One.md"], ["Two", "B/Two.md"], ["Three", null]]))).not.toBe(base);
    expect(bookSignature(book([["One", "B/One.md"]]))).not.toBe(base);
    expect(bookSignature(book([["Two", "B/Two.md"], ["One", "B/One.md"]]))).not.toBe(base);
    expect(bookSignature({ ...book([["One", "B/One.md"], ["Two", "B/Two.md"]]), vaultPath: "C/B.md" })).not.toBe(base);
  });
});

describe("planGroups", () => {
  it("keeps unchanged groups and draws new and changed ones, in list order", () => {
    const drawn = new Map([
      ["a", "1"],
      ["b", "2"],
      ["gone", "3"],
    ]);
    const plan = planGroups(drawn, [
      { key: "new", sig: "9" },
      { key: "a", sig: "1" },
      { key: "b", sig: "2*" },
    ]);
    expect([...plan.keep]).toEqual(["a"]);
    expect(plan.draw).toEqual(["new", "b"]);
  });
});

describe("placements", () => {
  it("moves nothing when the order is already right", () => {
    expect(placements(["a", "b", "c"], ["a", "b", "c"])).toEqual([]);
  });

  it("a scene switch moves only the two groups that changed", () => {
    // On screen: the kept groups in their old order, then the two redrawn ones
    // appended (new "this scene" = s7, old one = s2, which goes back to its slot).
    const kept = ["P", "s1", "s3", "s4", "s5", "s6", "s8", "s9"];
    const onScreen = [...kept, "s7", "s2"];
    const desired = ["s7", "P", "s1", "s2", "s3", "s4", "s5", "s6", "s8", "s9"];
    const moves = placements(onScreen, desired);
    expect(moves).toEqual([
      { key: "s7", before: "P" },
      { key: "s2", before: "s3" },
    ]);
    expect(apply(onScreen, desired)).toEqual(desired);
  });

  it("reaches any order (random permutations)", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 200; round++) {
      const keys = Array.from({ length: 1 + Math.floor(rand() * 12) }, (_, i) => `k${i}`);
      const shuffled = [...keys].sort(() => rand() - 0.5);
      expect(apply(shuffled, keys)).toEqual(keys);
    }
  });
});

describe("uniqueKeys", () => {
  it("tells repeated keys apart and leaves the rest as they are", () => {
    expect(uniqueKeys(["a", "b", "a", "a"])).toEqual(["a", "b", "a\u00002", "a\u00003"]);
  });
});
