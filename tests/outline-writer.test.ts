// @vitest-environment happy-dom
/**
 * The one outline queue (`OutlineWriter`): edits from two surfaces build on each
 * other, an undo puts every file back exactly, and it steps aside for anything
 * changed since.
 */
import { describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { OutlineWriter } from "../src/outliner/outline-writer";
import { currentOutline } from "../src/outliner/apply-outline";
import { OutlineTree } from "../src/outliner/outline";
import { OutlineOp, opMoveAct, opMoveChapter, opMoveScene, opSetChapterTarget, sameOutline } from "../src/outliner/outline-ops";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";

const INDEX = "Book/Book.md";
const S = (title: string) => `Book/Scenes/${title}.md`;

interface Spec {
  scenes: { title: string; chapter?: string; act?: string; inactive?: boolean }[];
  inkswell?: string;
}

async function mount({ scenes, inkswell }: Spec) {
  const app = new FakeApp({
    [INDEX]:
      `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n${scenes.map((s) => `    - ${s.title}\n`).join("")}  ignoredFiles: []\n` +
      `${inkswell ? `inkswell:\n${inkswell}` : ""}---\nNotes.\n`,
    ...Object.fromEntries(
      scenes.map((s) => {
        const fm = [s.chapter && `chapter: ${s.chapter}`, s.act && `act: ${s.act}`].filter(Boolean).join("\n");
        return [S(s.title), `${fm ? `---\n${fm}\n---\n` : ""}${s.title} prose.\n`];
      })
    ),
  });
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const marked: string[] = [];
  const writer = new OutlineWriter(app.asApp(), store, (p) => marked.push(p));
  const files = () => Object.fromEntries([INDEX, ...scenes.map((s) => S(s.title))].map((p) => [p, app.vault.raw(p)]));
  const order = () => (parseNote(app.vault.raw(INDEX) ?? "").data["longform"] as { scenes: string[] }).scenes;
  const ink = () => (parseNote(app.vault.raw(INDEX) ?? "").data["inkswell"] ?? {}) as Record<string, unknown>;
  const now = () => currentOutline(app.asApp(), store.getProject(INDEX)!);
  return { app, store, writer, marked, files, order, ink, now };
}

const CH = (id: string, title: string, first?: string, act?: string) =>
  `    - id: ${id}\n      title: ${title}\n${act ? `      actId: ${act}\n` : ""}${first ? `      firstScene: ${first}\n` : ""}`;
const TWO: Spec = {
  scenes: [
    { title: "One", chapter: "A", act: "I" },
    { title: "Two", chapter: "A", act: "I" },
    { title: "Three", chapter: "B", act: "I" },
  ],
  inkswell: `  acts:\n    - id: a1\n      title: I\n  chapters:\n${CH("c1", "A", "One", "a1")}${CH("c2", "B", "Three", "a1")}`,
};

describe("OutlineWriter", () => {
  it("writes a move and marks every file it touches", async () => {
    const { writer, order, app, marked } = await mount(TWO);
    expect(await writer.commit(INDEX, opMoveScene("One", "c2"))).not.toBeNull();
    expect(order()).toEqual(["Two", "Three", "One"]);
    expect(readSceneMeta(app.asApp(), app.file(S("One"))).chapter).toBe("B");
    expect(new Set(marked)).toEqual(new Set([S("One"), INDEX]));
  });

  it("resolves null and writes nothing for a move that changes nothing", async () => {
    const { writer, files } = await mount(TWO);
    const before = files();
    expect(await writer.commit(INDEX, opMoveScene("Three", "c2"))).toBeNull();
    expect(await writer.commit("Gone.md", opMoveScene("Three", "c2"))).toBeNull();
    expect(files()).toEqual(before);
  });

  it("two edits at once both land, and leave no stray chapter while the index is still to be re-read", async () => {
    const { writer, store, order, ink } = await mount(TWO);
    // The scene notes are re-read at once here, the index only after a while.
    const lagging = store as unknown as { getProject: ProjectStore["getProject"]; notify: (changed: Set<string>) => void };
    const real = store.getProject.bind(store);
    const stale = real(INDEX);
    lagging.getProject = () => stale;
    setTimeout(() => {
      lagging.getProject = real;
      lagging.notify(new Set([INDEX]));
    }, 80);
    await Promise.all([writer.commit(INDEX, opMoveScene("One", "c2")), writer.commit(INDEX, opSetChapterTarget("c1", 900))]);
    expect(order()).toEqual(["Two", "Three", "One"]);
    expect(ink()["chapters"]).toEqual([
      { id: "c1", title: "A", actId: "a1", firstScene: "Two", targetWords: 900 },
      { id: "c2", title: "B", actId: "a1", firstScene: "Three" },
    ]);
  });

  it("an edit goes ahead anyway when the one before it never shows up", async () => {
    const { writer, store, ink } = await mount(TWO);
    const stale = store.getProject(INDEX);
    (store as unknown as { getProject: () => typeof stale }).getProject = () => stale;
    await writer.commit(INDEX, opSetChapterTarget("c1", 900));
    await writer.commit(INDEX, opSetChapterTarget("c2", 400));
    expect((ink()["chapters"] as { targetWords?: number }[]).map((c) => c.targetWords)).toEqual([900, 400]);
  });

  it("a scene moved there and back at once ends with its own chapter again", async () => {
    const { writer, files, app } = await mount(TWO);
    const before = files();
    await Promise.all([
      writer.commit(INDEX, opMoveScene("One", "c2")),
      writer.commit(INDEX, opMoveScene("One", "c1", "Two")),
    ]);
    await flushAsync();
    expect(readSceneMeta(app.asApp(), app.file(S("One"))).chapter).toBe("A");
    expect(files()).toEqual(before);
  });
});

describe("undo", () => {
  it("puts the scene, its chapter and the order back, byte for byte", async () => {
    const { writer, files } = await mount(TWO);
    const before = files();
    const edit = await writer.commit(INDEX, opMoveScene("One", "c2"), { onlyChanges: true });
    await flushAsync();
    expect(files()).not.toEqual(before);
    expect(await edit!.undo()).toBe(true);
    await flushAsync();
    expect(files()).toEqual(before);
  });

  it("brings back an act the outline has no place for", async () => {
    const { writer, files } = await mount({ ...TWO, scenes: [...TWO.scenes, { title: "Loose", act: "Someday" }] });
    const before = files();
    const edit = await writer.commit(INDEX, opMoveScene("Loose", "c1"), { onlyChanges: true });
    await flushAsync();
    await edit!.undo();
    await flushAsync();
    expect(files()).toEqual(before);
  });

  it("does nothing once the outline has changed since", async () => {
    const { writer, files } = await mount(TWO);
    const edit = await writer.commit(INDEX, opMoveScene("One", "c2"));
    await writer.commit(INDEX, opSetChapterTarget("c2", 500));
    await flushAsync();
    const after = files();
    expect(await edit!.undo()).toBe(false);
    expect(files()).toEqual(after);
  });

  it("works once", async () => {
    const { writer, files } = await mount(TWO);
    const before = files();
    const edit = await writer.commit(INDEX, opMoveScene("One", "c2"));
    expect(await edit!.undo()).toBe(true);
    expect(await edit!.undo()).toBe(false);
    await flushAsync();
    expect(files()).toEqual(before);
  });

  it("is not redone by the next edit, even after another device moves the scene", async () => {
    const { writer, app, order } = await mount(TWO);
    const edit = await writer.commit(INDEX, opMoveScene("One", "c2"));
    await edit!.undo();
    await flushAsync();
    // Sync: One goes to the end of its own chapter.
    const text = app.vault.raw(INDEX)!.replace("    - One\n    - Two\n", "    - Two\n    - One\n").replace("firstScene: One", "firstScene: Two");
    await app.vault.modify(app.file(INDEX), text);
    await flushAsync();
    await writer.commit(INDEX, opSetChapterTarget("c2", 100));
    expect(order()).toEqual(["Two", "One", "Three"]);
  });

  it("puts a serial's arcs back, also one the move left without a chapter", async () => {
    const { writer, files, ink } = await mount({
      scenes: ["Ch 1", "Ch 2", "Ch 3"].map((title) => ({ title, chapter: title })),
      inkswell:
        `  form: serial\n  arcs:\n    - id: x\n      title: X\n      firstScene: Ch 1\n    - id: y\n      title: Y\n      firstScene: Ch 3\n` +
        `  chapters:\n${CH("c1", "Ch 1", "Ch 1")}${CH("c2", "Ch 2", "Ch 2")}${CH("c3", "Ch 3", "Ch 3")}`,
    });
    const before = files();
    const edit = await writer.commit(INDEX, opMoveChapter("c3", null, "c2"), { onlyChanges: true });
    await flushAsync();
    expect((ink()["arcs"] as { firstScene?: string }[])[1].firstScene).toBeUndefined();
    expect(await edit!.undo()).toBe(true);
    await flushAsync();
    expect(files()).toEqual(before);
  });
});

describe("onlyChanges", () => {
  it("a leftover act doesn't come along into a chapter outside the acts", async () => {
    const { writer, app, now } = await mount({
      scenes: [{ title: "One", chapter: "A" }, { title: "Loose", act: "Someday" }],
      inkswell: `  chapters:\n${CH("c1", "A", "One")}`,
    });
    await writer.commit(INDEX, opMoveScene("Loose", "c1"), { onlyChanges: true });
    await flushAsync();
    expect(app.vault.raw(S("Loose"))).toBe("---\nchapter: A\n---\nLoose prose.\n");
    expect(now().acts).toEqual([]);
  });
  const stray: Spec = {
    scenes: [{ title: "One", act: "Someday" }, { title: "Two", act: "Someday" }, { title: "Three", act: "Someday" }],
  };
  it("reordering a book that only has acts written on its scenes leaves the scene notes alone", async () => {
    const { writer, files, order } = await mount(stray);
    const before = files();
    await writer.commit(INDEX, opMoveScene("Three", null, "One"), { onlyChanges: true });
    expect(order()).toEqual(["Three", "One", "Two"]);
    expect({ ...files(), [INDEX]: "" }).toEqual({ ...before, [INDEX]: "" });
  });
  it("without it the notes follow the outline, as Structure always did", async () => {
    const { writer, app } = await mount(stray);
    await writer.commit(INDEX, opMoveScene("Three", null, "One"));
    expect(app.vault.raw(S("One"))).not.toContain("Someday");
  });
});

describe("random books", () => {
  // OUTLINE_SEEDS="1000:500" sweeps 500 books from seed 1000.
  const [FIRST, SEEDS] = (process.env["OUTLINE_SEEDS"] ?? "1:60").split(":").map(Number);
  /** mulberry32 */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  it("every edit lands as planned, touches only what it moves, and undoes exactly", async () => {
    let undone = 0;
    const book = async (seed: number): Promise<void> => {
      const r = rng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
      const acts = r() < 0.6 ? ["a1", "a2"] : [];
      const configured = r() < 0.7;
      const scenes: Spec["scenes"] = [];
      let chapters = "";
      const count = Math.floor(r() * 5);
      for (let c = 0; c < count; c++) {
        const act = acts.length && r() < 0.8 ? pick(acts) : undefined;
        const title = r() < 0.2 ? "Same" : `Ch${c}`;
        const size = Math.floor(r() * 4);
        for (let i = 0; i < size; i++) scenes.push({ title: `S${scenes.length}`, chapter: title, act: act && `Act ${act}` });
        chapters += CH(`c${c}`, title, size ? `S${scenes.length - size}` : undefined, act);
        if (r() < 0.3) scenes.push({ title: `S${scenes.length}`, act: r() < 0.5 ? "Stray" : undefined });
      }
      while (scenes.length < 2) scenes.push({ title: `S${scenes.length}` });
      const inkswell = configured
        ? `${acts.length ? `  acts:\n${acts.map((a) => `    - id: ${a}\n      title: Act ${a}\n`).join("")}` : ""}${chapters ? `  chapters:\n${chapters}` : ""}`
        : undefined;
      const m = await mount({ scenes, inkswell });

      if (r() < 0.5) {
        await m.writer.commit(INDEX, opMoveScene(pick(scenes).title, null), { onlyChanges: true });
        await flushAsync();
      }
      const before = m.files();
      const tree: OutlineTree = m.now();
      const all = [...tree.acts.flatMap((a) => a.chapters), ...tree.looseChapters];
      const ops: OutlineOp[] = [opMoveScene(pick(scenes).title, all.length && r() < 0.8 ? pick(all).id : null)];
      if (all.length) ops.push(opMoveChapter(pick(all).id, tree.acts.length && r() < 0.7 ? pick(tree.acts).id : null));
      if (tree.acts.length > 1) ops.push(opMoveAct(tree.acts[0].id));
      const op = pick(ops);
      let planned: OutlineTree | null = null;
      const edit = await m.writer.commit(INDEX, op, { onlyChanges: true, planned: (t) => (planned = t) });
      await flushAsync();
      if (!edit) {
        expect(m.files(), `seed ${seed}`).toEqual(before);
        return;
      }
      expect(sameOutline(m.now(), planned!), `seed ${seed} landed`).toBe(true);
      const moved = new Set(op.moved!(tree));
      for (const s of scenes) {
        if (!moved.has(s.title)) expect(m.files()[S(s.title)], `seed ${seed} ${s.title}`).toBe(before[S(s.title)]);
      }
      expect(await edit.undo(), `seed ${seed} undo`).toBe(true);
      await flushAsync();
      expect(sameOutline(m.now(), tree), `seed ${seed} back`).toBe(true);
      const data = (files: Record<string, string | undefined>) =>
        Object.fromEntries(Object.entries(files).map(([p, text]) => [p, parseNote(text ?? "").data]));
      const [was, is] = [data(before), data(m.files())];
      // A book whose chapters were only in its scenes got them written into the
      // index with its first edit. An undo keeps that: it's the same outline.
      if (!was[INDEX]["inkswell"]) delete is[INDEX]["inkswell"];
      expect(is, `seed ${seed} files`).toEqual(was);
      undone++;
    };
    // Nearly all of a book is waiting for the store, so they run side by side.
    await Promise.all(Array.from({ length: SEEDS }, (_, i) => book(FIRST + i)));
    expect(undone).toBeGreaterThan(SEEDS / 3);
  }, 60000);
});
