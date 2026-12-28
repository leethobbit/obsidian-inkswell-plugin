// @vitest-environment happy-dom
/**
 * Plan → Structure → Tree commits its edits to the outline as the vault has
 * it NOW, never the tree built at render (data-safety #43): the host defers
 * re-rendering while a field in the body has focus (a chapter target), and
 * writing the render-time tree back undid another device's scene moves and
 * planned chapters. The real OutlinePanel renders under happy-dom over the
 * in-memory FakeApp; it is NOT re-rendered on store notifies here, which is
 * exactly the host's deferral while the target box has focus.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { OutlinePanel } from "../src/plan/outline-panel";
import { OutlineWriter } from "../src/outliner/outline-writer";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

const INDEX = "Book/Book.md";
const indexText = (scenes: string[], chapters: string): string =>
  `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n${scenes
    .map((s) => `    - ${s}`)
    .join("\n")}\ninkswell:\n  chapters:\n${chapters}---\n`;
const CH_BEFORE =
  "    - id: c1\n      title: Chapter 1\n      firstScene: One\n" +
  "    - id: c2\n      title: Chapter 2\n      firstScene: Three\n";
const CH_PHONE = CH_BEFORE + "    - id: c3\n      title: Interlude\n";

function seed(): FakeApp {
  return new FakeApp({
    [INDEX]: indexText(["One", "Two", "Three"], CH_BEFORE),
    "Book/Scenes/One.md": "---\nchapter: Chapter 1\n---\nOne.\n",
    "Book/Scenes/Two.md": "---\nchapter: Chapter 1\n---\nTwo.\n",
    "Book/Scenes/Three.md": "---\nchapter: Chapter 2\n---\nThree.\n",
  });
}

async function mount(app: FakeApp) {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const plugin = {
    selfWrites: { mark: () => {} },
    outlineWriter: new OutlineWriter(app.asApp(), store, () => {}),
    stats: { sceneWords: async () => 0 },
    settings: {},
    openBeats: () => {},
    openSceneInWrite: () => {},
  };
  const panel = new OutlinePanel(app.asApp(), plugin as never, store, new ActiveProject(INDEX));
  const container = document.createElement("div");
  document.body.appendChild(container);
  panel.render(container);
  await flushAsync();
  const target = (id: string) =>
    container.querySelector<HTMLInputElement>(`[data-inkswell-field="outline:target:${id}"]`) as HTMLInputElement;
  return { store, panel, container, target };
}

/** The writer types a target and presses Enter / clicks away (`change`). */
function setTarget(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("change"));
}

function chaptersOf(app: FakeApp): Array<{ id: string; title: string; targetWords?: number }> {
  const ink = parseNote(app.vault.raw(INDEX) ?? "").data["inkswell"] as Record<string, unknown>;
  return (ink["chapters"] ?? []) as Array<{ id: string; title: string; targetWords?: number }>;
}

function sceneOrder(app: FakeApp): string[] {
  return (parseNote(app.vault.raw(INDEX) ?? "").data["longform"] as { scenes: string[] }).scenes;
}

describe("Outline tree edits apply to the current outline (#43)", () => {
  it("a chapter-target edit made on the render-time tree keeps the other device's scene move and planned chapter", async () => {
    const app = seed();
    const { target } = await mount(app);
    const box = target("c1");
    box.focus();

    // Sync delivers the phone's restructure while the target box has focus:
    // Two moved into Chapter 2 (after Three), plus a planned chapter.
    await app.vault.modify(app.file("Book/Scenes/Two.md"), "---\nchapter: Chapter 2\n---\nTwo.\n");
    await app.vault.modify(app.file(INDEX), indexText(["One", "Three", "Two"], CH_PHONE));
    await flushAsync();

    setTarget(box, "2500");
    await flushAsync();

    const chapters = chaptersOf(app);
    expect({
      twoChapter: readSceneMeta(app.asApp(), app.file("Book/Scenes/Two.md")).chapter,
      plannedKept: chapters.some((c) => c.title === "Interlude"),
      order: sceneOrder(app),
      target: chapters.find((c) => c.title === "Chapter 1")?.targetWords,
    }).toEqual({ twoChapter: "Chapter 2", plannedKept: true, order: ["One", "Three", "Two"], target: 2500 });
  });

  it("two quick edits in a row both land", async () => {
    const app = seed();
    const { target } = await mount(app);
    setTarget(target("c1"), "2500");
    setTarget(target("c2"), "4000");
    await flushAsync();
    const chapters = chaptersOf(app);
    expect(chapters.find((c) => c.id === "c1")?.targetWords).toBe(2500);
    expect(chapters.find((c) => c.id === "c2")?.targetWords).toBe(4000);
  });

  it("an edit the store doesn't show yet is replayed under the next one, not undone by it", async () => {
    const app = seed();
    const { store, target } = await mount(app);
    // The store lags this panel's own writes (the metadata cache re-indexes
    // after each one): it keeps handing out the outline from before them.
    const before = store.getProject(INDEX);
    (store as unknown as { getProject: () => typeof before }).getProject = () => before;

    setTarget(target("c1"), "2500");
    await flushAsync();
    setTarget(target("c2"), "4000");
    // The second edit waits a moment for the first to show, then goes ahead.
    await vi.waitFor(() => expect(chaptersOf(app).find((c) => c.id === "c2")?.targetWords).toBe(4000), 2000);
    expect(chaptersOf(app).find((c) => c.id === "c1")?.targetWords).toBe(2500);
  });

  it("an edit that has landed is not redone after another device changes the same chapter", async () => {
    const app = seed();
    const { target } = await mount(app);
    setTarget(target("c1"), "2500");
    await flushAsync();
    expect(chaptersOf(app).find((c) => c.id === "c1")?.targetWords).toBe(2500);

    // The phone then sets Chapter 1's target to 1000.
    const phone = CH_BEFORE.replace("firstScene: One\n", "firstScene: One\n      targetWords: 1000\n");
    await app.vault.modify(app.file(INDEX), indexText(["One", "Two", "Three"], phone));
    await flushAsync();

    setTarget(target("c2"), "4000");
    await flushAsync();
    const chapters = chaptersOf(app);
    expect(chapters.find((c) => c.id === "c1")?.targetWords).toBe(1000);
    expect(chapters.find((c) => c.id === "c2")?.targetWords).toBe(4000);
  });

  it("clearing a target removes it", async () => {
    const app = new FakeApp({
      [INDEX]: indexText(["One"], "    - id: c1\n      title: Chapter 1\n      firstScene: One\n      targetWords: 3000\n"),
      "Book/Scenes/One.md": "---\nchapter: Chapter 1\n---\nOne.\n",
    });
    const { target } = await mount(app);
    expect(target("c1").value).toBe("3000");
    setTarget(target("c1"), "");
    await flushAsync();
    expect(chaptersOf(app).find((c) => c.id === "c1")?.targetWords).toBeUndefined();
  });
});
