import { describe, expect, it } from "vitest";
import { OutlineTree, SceneRef } from "../src/outliner/outline";
import {
  opAddChapter,
  opDeleteChapter,
  opMoveScene,
  opRenameChapter,
  opSetChapterTarget,
  replayPending,
  sameOutline,
} from "../src/outliner/outline-ops";

const scene = (title: string): SceneRef => ({ title, path: `Book/Scenes/${title}.md`, indent: 0 });

function tree(): OutlineTree {
  return {
    acts: [],
    looseChapters: [
      { id: "c1", title: "Chapter 1", scenes: [scene("One"), scene("Two")] },
      { id: "c2", title: "Chapter 2", scenes: [scene("Three")] },
    ],
    unassignedScenes: [],
    reading: [],
  };
}

const titles = (t: OutlineTree) => t.looseChapters.map((c) => [c.title, c.scenes.map((s) => s.title)]);

describe("outline operations", () => {
  it("are idempotent: applied twice they change nothing more", () => {
    const ops = [
      opMoveScene("Two", "c2"),
      opSetChapterTarget("c1", 2500),
      opRenameChapter("c2", "Second"),
      opAddChapter({ id: "c3", title: "Interlude", scenes: [] }, null),
      opDeleteChapter("c1"),
    ];
    for (const op of ops) {
      const once = op(tree());
      expect(sameOutline(op(once), once)).toBe(true);
    }
  });

  it("leave the tree alone when their target is gone", () => {
    const t = tree();
    expect(opSetChapterTarget("gone", 100)(t)).toBe(t);
    expect(opRenameChapter("gone", "X")(t)).toBe(t);
    expect(opDeleteChapter("gone")(t)).toBe(t);
  });

  it("delete a chapter with the scenes it has now, not the ones it had", () => {
    const moved = opMoveScene("Three", "c1")(tree());
    const after = opDeleteChapter("c1")(moved);
    expect(after.unassignedScenes.map((s) => s.title)).toEqual(["One", "Two", "Three"]);
  });
});

describe("replayPending", () => {
  it("keeps an edit the current outline doesn't show yet and applies it first", () => {
    const pending = [opMoveScene("Two", "c2")];
    const { base, pending: kept } = replayPending(tree(), pending);
    expect(kept).toHaveLength(1);
    expect(titles(base)).toEqual([
      ["Chapter 1", ["One"]],
      ["Chapter 2", ["Three", "Two"]],
    ]);
  });

  it("drops an edit that has landed", () => {
    const landed = opMoveScene("Two", "c2")(tree());
    const { base, pending } = replayPending(landed, [opMoveScene("Two", "c2")]);
    expect(pending).toHaveLength(0);
    expect(sameOutline(base, landed)).toBe(true);
  });

  it("replays over another device's change instead of reverting it", () => {
    // The phone added a planned chapter; this panel's target edit is pending.
    const phone: OutlineTree = {
      ...tree(),
      looseChapters: [...tree().looseChapters, { id: "c3", title: "Interlude", scenes: [] }],
    };
    const { base } = replayPending(phone, [opSetChapterTarget("c1", 2500)]);
    expect(base.looseChapters.map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Interlude"]);
    expect(base.looseChapters[0].targetWords).toBe(2500);
  });
});
