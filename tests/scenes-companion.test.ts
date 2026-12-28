// @vitest-environment happy-dom
/**
 * The Scenes companion through the real panel and the real writes: rearranging
 * by drag and by menu, the way back, where a click opens a scene, and a list
 * that stays put while nothing it shows has changed.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { CurrentScene } from "../src/scenes/current-scene";
import { ScenesCompanionView } from "../src/companions/scenes-companion";
import { OutlinePanel } from "../src/plan/outline-panel";
import { OutlineWriter } from "../src/outliner/outline-writer";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

const undo = vi.hoisted(() => ({ links: [] as HTMLElement[], notices: [] as string[] }));
vi.mock("obsidian", async (original) => {
  const real = await original<Record<string, unknown>>();
  return {
    ...real,
    Notice: class {
      constructor(message: string | DocumentFragment) {
        if (typeof message === "string") undo.notices.push(message);
        else {
          undo.notices.push(message.textContent ?? "");
          undo.links.push(message.querySelector("a") as HTMLElement);
        }
      }
      hide(): void {}
    },
  };
});

beforeAll(() => {
  installObsidianDom();
  (globalThis as unknown as Record<string, unknown>)["createFragment"] = (cb: (f: DocumentFragment) => void) => {
    const frag = document.createDocumentFragment();
    (frag as unknown as Record<string, unknown>)["createSpan"] = () => frag.appendChild(document.createElement("span"));
    cb(frag);
    return frag;
  };
});

const INDEX = "Book/Book.md";
const S = (name: string) => `Book/Scenes/${name}.md`;
const seed = () =>
  new FakeApp({
    [INDEX]:
      "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n" +
      "    - S1\n    - S2\n    - S3\n    - U1\n    - U2\n  ignoredFiles: []\n" +
      "inkswell:\n  acts:\n    - id: a1\n      title: I\n    - id: a2\n      title: II\n  chapters:\n" +
      "    - id: c1\n      title: One\n      actId: a1\n      firstScene: S1\n" +
      "    - id: c2\n      title: Two\n      actId: a1\n      firstScene: S3\n" +
      "    - id: c3\n      title: Planned\n      actId: a2\n---\n",
    [S("S1")]: "---\nchapter: One\nact: I\nstatus: draft\n---\n1\n",
    [S("S2")]: "---\nchapter: One\nact: I\n---\n2\n",
    [S("S3")]: "---\nchapter: Two\nact: I\n---\n3\n",
    [S("U1")]: "u1\n",
    [S("U2")]: "u2\n",
  });

let app: FakeApp;
let view: ScenesCompanionView;
let store: ProjectStore;
let plugin: Record<string, unknown> & { settings: { companionSceneTarget: "write" | "tab" } };
let opened: string[];

beforeEach(async () => {
  undo.links.length = 0;
  undo.notices.length = 0;
  opened = [];
  app = seed();
  store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  Object.assign(app.asApp(), {
    workspace: {
      ...app.asApp().workspace,
      iterateAllLeaves: () => {},
      getLeaf: (how: unknown) => ({ openFile: (f: { path: string }) => opened.push(`${how === false ? "here" : String(how)} ${f.path}`) }),
    },
  });
  plugin = {
    app: app.asApp(),
    store,
    activeProject: new ActiveProject(INDEX),
    currentScene: new CurrentScene(),
    outlineWriter: new OutlineWriter(app.asApp(), store, () => {}),
    selfWrites: { mark: () => {} },
    stats: { sceneWords: async () => 0 },
    settings: { disabledFeatures: [], listOverrides: {}, companionSceneTarget: "write" },
    saveSettings: vi.fn(async () => {}),
    openSceneInWrite: (p: string) => opened.push(`write ${p}`),
  } as never;
  view = new ScenesCompanionView({ app: app.asApp() } as never, plugin as never);
  document.body.appendChild(view.contentEl);
  await view.onOpen();
  await flushAsync();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const index = () => parseNote(app.vault.raw(INDEX) ?? "").data;
const order = () => (index()["longform"] as { scenes: string[] }).scenes.join(" ");
const chapterOf = (s: string) => readSceneMeta(app.asApp(), app.file(S(s))).chapter;
const row = (title: string) =>
  Array.from(view.contentEl.querySelectorAll<HTMLElement>(".inkswell-companion__scenerow")).find((r) => r.dataset.outlineId === title)!;
const chapter = (id: string) => view.contentEl.querySelector<HTMLElement>(`details[data-outline-id="${id}"]`)!;
const head = (id: string) => chapter(id).querySelector<HTMLElement>("summary")!;
const listed = () =>
  Array.from(view.contentEl.querySelectorAll<HTMLElement>("summary, .inkswell-companion__group, .inkswell-companion__scenerow"))
    .map((e) => e.dataset.outlineId ?? e.firstChild?.textContent)
    .join(" | ");

/** Drag `from` over `to`, `y` of the way down `box` (default `to`). Returns the hint. */
async function drag(from: HTMLElement, to: HTMLElement, y = 0.5, box = to): Promise<string> {
  box.getBoundingClientRect = () => ({ top: 100, bottom: 140, height: 40 }) as DOMRect;
  const fire = (el: HTMLElement, type: string) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { clientY: 100 + 40 * y, dataTransfer: { setData: () => {} } });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  };
  fire(from, "dragstart");
  const taken = fire(to, "dragover");
  const hint = view.contentEl.querySelector(".is-drop-above, .is-drop-below, .is-drop-target");
  const seen = hint ? Array.from(hint.classList).find((c) => c.startsWith("is-drop-"))! : taken ? "?" : "none";
  fire(to, "drop");
  fire(from, "dragend");
  await flushAsync();
  return seen;
}

/** The titles in a row's menu, and a click on one. */
function menuOf(el: HTMLElement) {
  const items: { title: string; disabled: boolean; click: () => void }[] = [];
  vi.spyOn(Menu.prototype, "addItem").mockImplementation(function (this: Menu, cb) {
    const entry = { title: "", disabled: false, click: () => {} };
    const item: Record<string, unknown> = {};
    const chain = (fn: (v: never) => void) => (v: never) => (fn(v), item);
    Object.assign(item, {
      setTitle: chain((v) => (entry.title = v)),
      setDisabled: chain((v) => (entry.disabled = v)),
      onClick: chain((v) => (entry.click = v)),
      setIcon: chain(() => {}),
      setChecked: chain(() => {}),
      setWarning: chain(() => {}),
      setSection: chain(() => {}),
    });
    cb(item as never);
    items.push(entry);
    return this;
  });
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  vi.restoreAllMocks();
  return { items, click: async (title: string) => (items.find((i) => i.title === title)!.click(), flushAsync()) };
}

describe("rearranging", () => {
  it("lists every act and chapter, also empty ones, so a chapter never leaves the list with its last scene", async () => {
    expect(listed()).toBe("I | One · 2 scenes | S1 | S2 | Two · 1 scene | S3 | II | Planned · 0 scenes | Not in a chapter | U1 | U2");
    await drag(row("S3"), head("c3"));
    expect(listed()).toBe("I | One · 2 scenes | S1 | S2 | Two · 0 scenes | II | Planned · 1 scene | S3 | Not in a chapter | U1 | U2");
  });

  it("drops a scene above or below another, into its chapter", async () => {
    expect(await drag(row("S1"), row("S3"), 0.9)).toBe("is-drop-below");
    expect(order()).toBe("S2 S3 S1 U1 U2");
    expect(chapterOf("S1")).toBe("Two");
    expect(await drag(row("S1"), row("S2"), 0.1)).toBe("is-drop-above");
    expect(order()).toBe("S1 S2 S3 U1 U2");
    expect(chapterOf("S1")).toBe("One");
  });

  it("drops a scene on a chapter's title: last in it, also in an empty one", async () => {
    expect(await drag(row("S3"), head("c1"))).toBe("is-drop-target");
    expect(order()).toBe("S1 S2 S3 U1 U2");
    expect(chapterOf("S3")).toBe("One");
    await drag(row("U1"), head("c3"));
    expect(chapterOf("U1")).toBe("Planned");
  });

  it("reorders scenes without a chapter, and takes one out of its chapter", async () => {
    await drag(row("U2"), row("U1"), 0.1);
    expect(order()).toBe("S1 S2 S3 U2 U1");
    const loose = view.contentEl.querySelector<HTMLElement>(".inkswell-companion__group")!;
    expect(await drag(row("S1"), loose)).toBe("is-drop-target");
    expect(chapterOf("S1")).toBeUndefined();
    expect(order()).toBe("S2 S3 U2 U1 S1");
  });

  it("drops a chapter above or below another, wherever on it, and on an act's title", async () => {
    expect(await drag(head("c1"), row("S3"), 0.9, chapter("c2"))).toBe("is-drop-below");
    expect(order()).toBe("S3 S1 S2 U1 U2");
    expect(await drag(head("c1"), view.contentEl.querySelectorAll<HTMLElement>("summary")[3])).toBe("is-drop-target");
    expect(readSceneMeta(app.asApp(), app.file(S("S1"))).act).toBe("II");
  });

  it("shows no landing place on the row itself", async () => {
    const before = app.vault.raw(INDEX);
    expect(await drag(row("S1"), row("S1"), 0.9)).toBe("none");
    expect(await drag(head("c1"), row("S1"), 0.9, chapter("c1"))).toBe("none");
    expect(app.vault.raw(INDEX)).toBe(before);
    expect(undo.notices).toEqual([]);
  });

  it("offers a way back that restores every file", async () => {
    const files = () => [INDEX, ...["S1", "S2", "S3", "U1", "U2"].map(S)].map((p) => app.vault.raw(p));
    const before = files();
    await drag(row("S1"), row("S3"), 0.9);
    expect(undo.notices).toEqual(["Moved “S1”. Undo"]);
    undo.links[0].click();
    await flushAsync();
    expect(files()).toEqual(before);
    expect(row("S1").closest("details")).toBe(chapter("c1"));
  });

  it("says so when the way back is gone", async () => {
    await drag(row("S1"), row("S3"), 0.9);
    await drag(row("U2"), row("U1"), 0.1);
    undo.links[0].click();
    await flushAsync();
    expect(undo.notices[2]).toBe("Not undone: the outline has changed since that move.");
    expect(order()).toBe("S2 S3 S1 U2 U1");
  });

  it("shares its queue with Structure: edits in both at once are both kept", async () => {
    const tree = document.body.appendChild(document.createElement("div"));
    new OutlinePanel(app.asApp(), plugin as never, store, plugin["activeProject"] as never).render(tree);
    const box = tree.querySelector<HTMLInputElement>('[data-inkswell-field="outline:target:c2"]')!;
    const moved = drag(row("S1"), row("S3"), 0.9);
    box.value = "1200";
    box.dispatchEvent(new Event("change"));
    await moved;
    await vi.waitFor(() => {
      const chapters = (index()["inkswell"] as { chapters: { id: string; targetWords?: number }[] }).chapters;
      expect(chapters.map((c) => [c.id, c.targetWords])).toEqual([["c1", undefined], ["c2", 1200], ["c3", undefined]]);
    });
    expect(order()).toBe("S2 S3 S1 U1 U2");
  });
});

describe("the row menu", () => {
  it("moves a scene a step, and greys out a step with nowhere to go", async () => {
    const menu = menuOf(row("S2"));
    expect(menu.items.slice(0, 2).map((i) => i.title)).toEqual(["Open in Write", "Open in new tab"]);
    await menu.click("Move down");
    expect(chapterOf("S2")).toBe("Two");
    expect(order()).toBe("S1 S2 S3 U1 U2");
    expect(menuOf(row("S1")).items.filter((i) => i.title.startsWith("Move")).map((i) => i.disabled)).toEqual([true, false]);
  });
  it("moves a chapter", async () => {
    await menuOf(head("c1")).click("Move down");
    expect(order()).toBe("S3 S1 S2 U1 U2");
  });
});

describe("opening a scene", () => {
  it("a click opens Write and Ctrl/Cmd-click a tab, or the other way round", () => {
    row("S1").dispatchEvent(new MouseEvent("click"));
    row("S1").dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    plugin.settings.companionSceneTarget = "tab";
    row("S1").dispatchEvent(new MouseEvent("click"));
    row("S1").dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    row("S1").dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    expect(opened).toEqual([`write ${S("S1")}`, `tab ${S("S1")}`, `here ${S("S1")}`, `write ${S("S1")}`, `tab ${S("S1")}`]);
  });
});

describe("the list stays put", () => {
  it("while a save changes nothing it shows", async () => {
    const before = row("S1");
    await app.vault.modify(app.file(S("S1")), "---\nchapter: One\nact: I\nstatus: draft\n---\nMore prose.\n");
    view.requestRender();
    await flushAsync();
    expect(row("S1")).toBe(before);
    await app.vault.modify(app.file(S("S1")), "---\nchapter: One\nact: I\nstatus: final\n---\nMore prose.\n");
    await flushAsync();
    expect(row("S1")).not.toBe(before);
  });

  it("under a drag, and catches up when it ends", async () => {
    const before = row("S1");
    before.dispatchEvent(new Event("dragstart"));
    await app.vault.modify(app.file(S("S2")), "---\nchapter: One\nact: I\nstatus: final\n---\n2\n");
    await flushAsync();
    expect(row("S1")).toBe(before);
    before.dispatchEvent(new Event("dragend"));
    await flushAsync();
    expect(row("S2").querySelector(".inkswell-status")).not.toBeNull();
  });
});
