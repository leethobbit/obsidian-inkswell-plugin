// @vitest-environment happy-dom
/**
 * #102 through the real panel and the real writes: Plan → Structure → Tree on
 * a book whose prologue sits outside the acts. Edits elsewhere leave it first
 * in the index, and it can be dragged back above Act I once it has ended up
 * last.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { OutlinePanel } from "../src/plan/outline-panel";
import { OutlineWriter } from "../src/outliner/outline-writer";
import { createScene } from "../src/outliner/create-scene";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

const INDEX = "Book/Book.md";
const SETTINGS = { baseFolder: "Inkswell", codexFolder: "Codex", coLocateCodex: true };
const PROLOGUE = "    - id: p\n      title: Prologue\n      firstScene: Pro\n";
const REST =
  "    - id: c1\n      title: One\n      actId: a1\n      firstScene: s1\n" +
  "    - id: c2\n      title: Two\n      actId: a2\n      firstScene: s2\n";

function seed(scenes: string[], chapters: string): FakeApp {
  return new FakeApp({
    [INDEX]:
      `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n` +
      scenes.map((s) => `    - ${s}\n`).join("") +
      `inkswell:\n  acts:\n    - id: a1\n      title: Act I\n    - id: a2\n      title: Act II\n  chapters:\n${chapters}---\n`,
    ...(scenes.includes("Pro") ? { "Book/Scenes/Pro.md": "---\nchapter: Prologue\n---\nBefore.\n" } : {}),
    "Book/Scenes/s1.md": "---\nchapter: One\nact: Act I\n---\nOne.\n",
    "Book/Scenes/s2.md": "---\nchapter: Two\nact: Act II\n---\nTwo.\n",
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
  return { store, panel, container };
}

const index = (app: FakeApp) => parseNote(app.vault.raw(INDEX) ?? "").data;
const sceneOrder = (app: FakeApp) => (index(app)["longform"] as { scenes: string[] }).scenes;
const chapterOrder = (app: FakeApp) =>
  ((index(app)["inkswell"] as { chapters: Array<{ title: string }> }).chapters ?? []).map((c) => c.title);
/** Act and chapter names, top to bottom. */
const drawn = (el: HTMLElement) =>
  Array.from(el.querySelectorAll(".is-act > .inkswell-outline__name, .is-chapter > .inkswell-outline__name > span:first-child")).map(
    (x) => x.textContent
  );

/** Drop the chapter `id` on `el`, `y` of the way down it. */
function dropChapter(el: Element, id: string, y = 0.5): string[] {
  el.getBoundingClientRect = () => ({ top: 100, height: 30, bottom: 130, left: 0, right: 0, width: 0, x: 0, y: 100 }) as DOMRect;
  const fire = (type: string) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, {
      clientY: 100 + 30 * y,
      dataTransfer: { types: ["inkswell/outline-chapter"], getData: () => id },
    });
    el.dispatchEvent(e);
  };
  fire("dragover");
  const hint = Array.from(el.classList).filter((c) => c.startsWith("is-drop-"));
  fire("drop");
  return hint;
}

describe("Structure keeps a prologue outside the acts in place (#102)", () => {
  it("setting another chapter's target leaves the scene list and the chapter list in order", async () => {
    const app = seed(["Pro", "s1", "s2"], PROLOGUE + REST);
    const { container } = await mount(app);
    expect(drawn(container)).toEqual(["Prologue", "Act I", "One", "Act II", "Two"]);
    const box = container.querySelector<HTMLInputElement>('[data-inkswell-field="outline:target:c2"]')!;
    box.value = "2500";
    box.dispatchEvent(new Event("change"));
    await flushAsync();
    expect(sceneOrder(app)).toEqual(["Pro", "s1", "s2"]);
    expect(chapterOrder(app)).toEqual(["Prologue", "One", "Two"]);
  });

  it.each([
    ["the space above Act I", ".inkswell-outline__gap", 0.5, "is-drop-target"],
    ["the top edge of Act I", ".inkswell-outline__row.is-act", 0.1, "is-drop-above"],
  ])("a prologue that ended up last can be dropped on %s", async (_name, target, y, hint) => {
    const app = seed(["s1", "s2", "Pro"], REST + PROLOGUE);
    const { panel, container } = await mount(app);
    expect(drawn(container)).toEqual(["Act I", "One", "Act II", "Two", "Prologue"]);
    expect(dropChapter(container.querySelector(target)!, "p", y)).toEqual([hint]);
    await flushAsync();
    expect(sceneOrder(app)).toEqual(["Pro", "s1", "s2"]);
    expect(chapterOrder(app)).toEqual(["Prologue", "One", "Two"]);
    expect(readSceneMeta(app.asApp(), app.file("Book/Scenes/Pro.md")).act).toBeUndefined();
    panel.render(container);
    expect(drawn(container)).toEqual(["Prologue", "Act I", "One", "Act II", "Two"]);
  });

  it("lower on the act's row, a chapter still goes into the act", async () => {
    const app = seed(["Pro", "s1", "s2"], PROLOGUE + REST);
    const { container } = await mount(app);
    expect(dropChapter(container.querySelector(".inkswell-outline__row.is-act")!, "p", 0.6)).toEqual(["is-drop-target"]);
    await flushAsync();
    expect(sceneOrder(app)).toEqual(["s1", "Pro", "s2"]);
    expect(readSceneMeta(app.asApp(), app.file("Book/Scenes/Pro.md")).act).toBe("Act I");
  });

  it("an empty prologue's first scene opens the book", async () => {
    const app = seed(["s1", "s2"], "    - id: p\n      title: Prologue\n" + REST);
    const { store } = await mount(app);
    await createScene(app.asApp(), store, SETTINGS, store.getProject(INDEX)!, {
      title: "Pro",
      afterTitle: null,
      meta: { chapter: "Prologue" },
      anchorChapter: "p",
    });
    expect(sceneOrder(app)).toEqual(["Pro", "s1", "s2"]);
  });
});
