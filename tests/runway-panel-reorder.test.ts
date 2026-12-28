// @vitest-environment happy-dom
/**
 * Reordering a serial through the real panels and the real writes: Runway's
 * drag and its Move up / Move down, and an arc staying put when its first
 * chapter is dragged in Structure → Tree or on Home.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { OutlinePanel } from "../src/plan/outline-panel";
import { OutlineWriter } from "../src/outliner/outline-writer";
import { RunwayPanel } from "../src/plan/runway-panel";
import { SceneRows } from "../src/views/explorer/scene-rows";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const INDEX = "Serial/Serial.md";
const note = (title: string) => `Serial/Chapters/${title}.md`;

/** Six chapters, the first two posted; arcs at Ch 1, Ch 4 and one planned. Every
 *  note carries a stray `act`, as the Tree would clear. */
function seed(extra: Record<string, string> = {}): FakeApp {
  const chapters = [1, 2, 3, 4, 5, 6].map((n) => `Ch ${n}`);
  return new FakeApp({
    [INDEX]:
      `---\nlongform:\n  format: scenes\n  title: Serial\n  sceneFolder: Chapters\n  scenes:\n${chapters.map((c) => `    - ${c}\n`).join("")}` +
      `inkswell:\n  form: serial\n  arcs:\n    - id: a1\n      title: One\n      firstScene: Ch 1\n` +
      `    - id: a2\n      title: Two\n      firstScene: Ch 4\n    - id: a3\n      title: Three\n---\nBody.\n`,
    ...Object.fromEntries(
      chapters.map((c, i) => [note(c), `---\nact: Old\n${i < 2 ? `posted: 2026-12-0${i + 1}\n` : ""}---\n${c} prose.\n`])
    ),
    ...extra,
  });
}

async function mount(app: FakeApp, form: "runway" | "tree" | "home") {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const marked: string[] = [];
  const active = new ActiveProject(INDEX);
  const plugin = {
    app: app.asApp(),
    selfWrites: { mark: (p: string) => marked.push(p) },
    outlineWriter: new OutlineWriter(app.asApp(), store, (p) => marked.push(p)),
    stats: { sceneWords: async () => 0 },
    settings: { listOverrides: {}, showWordCounts: false },
    store,
    activeProject: active,
    openSceneInWrite: () => {},
  };
  const el = document.body.appendChild(document.createElement("div"));
  const draw = () => {
    el.replaceChildren();
    if (form === "runway") {
      new RunwayPanel(app.asApp(), plugin as never, store, plugin.stats as never, () => {}).render(el);
    } else if (form === "tree") {
      new OutlinePanel(app.asApp(), plugin as never, store, active).render(el);
    } else {
      const rows = new SceneRows(app.asApp(), plugin as never, plugin.stats as never, () => {});
      const project = store.getProject(INDEX)!;
      project.scenes.forEach((s, i) => rows.render(el, project, s, i, null));
    }
  };
  draw();
  await flushAsync();
  return { el, draw, marked };
}

/** Runway as drawn: arc titles, chapters and the posted line, top to bottom. */
const drawn = (el: HTMLElement) =>
  Array.from(el.querySelectorAll(".inkswell-runway__arctitle, .inkswell-runway__title, .inkswell-runway__marker.is-posted"))
    .map((x) => (x.classList.contains("inkswell-runway__arctitle") ? `[${x.textContent}]` : x.classList.contains("is-posted") ? "===" : x.textContent))
    .join(" ");

const rowOf = (el: HTMLElement, selector: string, title: string) =>
  Array.from(el.querySelectorAll<HTMLElement>(selector)).find((r) => r.textContent?.includes(title))!;

/** Drag `source` onto `target`, `y` of the way down it. Returns the hint shown. */
async function drag(source: HTMLElement, target: HTMLElement, y: number): Promise<string[]> {
  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (k: string, v: string) => data.set(k, v),
    getData: (k: string) => data.get(k) ?? "",
    get types() {
      return [...data.keys()];
    },
  };
  target.getBoundingClientRect = () => ({ top: 100, height: 40 }) as DOMRect;
  const fire = (el: HTMLElement, type: string) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { clientY: 100 + 40 * y, dataTransfer });
    el.dispatchEvent(e);
  };
  fire(source, "dragstart");
  fire(target, "dragover");
  const hints = Array.from(target.classList).filter((c) => c.startsWith("is-drop-"));
  fire(target, "drop");
  fire(source, "dragend");
  await flushAsync();
  return hints;
}

const RUNWAY = ".inkswell-runway__row";
const handle = (el: HTMLElement, title: string) => rowOf(el, RUNWAY, title).querySelector<HTMLElement>(".inkswell-runway__main")!;

/** The items of the row's ⋯ menu: title → click. */
function menuOf(row: HTMLElement): Map<string, () => void> {
  const items = new Map<string, () => void>();
  vi.spyOn(Menu.prototype, "addItem").mockImplementation(function (this: Menu, cb: (i: never) => unknown) {
    let title = "";
    const item = {
      setTitle: (s: string) => ((title = s), item),
      setIcon: () => item,
      setDisabled: () => item,
      setChecked: () => item,
      onClick: (f: () => void) => (items.set(title, f), item),
    };
    cb(item as never);
    return this;
  });
  row.oncontextmenu!(new MouseEvent("contextmenu"));
  return items;
}

const START = "[One] Ch 1 Ch 2 === Ch 3 [Two] Ch 4 Ch 5 Ch 6 [Three]";

describe("Runway: dragging chapters", () => {
  it.each([
    ["Ch 6", "Ch 3", 0.2, "is-drop-above", "[One] Ch 1 Ch 2 === Ch 6 Ch 3 [Two] Ch 4 Ch 5 [Three]"],
    ["Ch 4", "Ch 5", 0.8, "is-drop-below", "[One] Ch 1 Ch 2 === Ch 3 [Two] Ch 5 Ch 4 Ch 6 [Three]"],
    ["Ch 6", "Ch 4", 0.2, "is-drop-above", "[One] Ch 1 Ch 2 === Ch 3 [Two] Ch 6 Ch 4 Ch 5 [Three]"],
    // The seam between two arcs: below Ch 3 is the end of One, above Ch 4 the start of Two.
    ["Ch 6", "Ch 3", 0.8, "is-drop-below", "[One] Ch 1 Ch 2 === Ch 3 Ch 6 [Two] Ch 4 Ch 5 [Three]"],
    ["Ch 3", "Ch 4", 0.2, "is-drop-above", "[One] Ch 1 Ch 2 [Two] === Ch 3 Ch 4 Ch 5 Ch 6 [Three]"],
    // Anywhere on the last posted chapter is right after it.
    ["Ch 5", "Ch 2", 0.1, "is-drop-below", "[One] Ch 1 Ch 2 === Ch 5 Ch 3 [Two] Ch 4 Ch 6 [Three]"],
  ])("%s onto %s (%d down)", async (from, to, y, hint, result) => {
    const app = seed();
    const { el, draw, marked } = await mount(app, "runway");
    expect(drawn(el)).toBe(START);
    expect(await drag(handle(el, from), rowOf(el, RUNWAY, to), y)).toEqual([hint]);
    draw();
    expect(drawn(el)).toBe(result);
    // Only the index was written: the chapters' own notes are untouched.
    expect(marked).toEqual([INDEX]);
    expect(app.vault.raw(note(from))).toContain("act: Old");
  });

  it("posted chapters can't be dragged, and nothing drops on one that isn't the last", async () => {
    const app = seed();
    const before = app.vault.raw(INDEX);
    const { el } = await mount(app, "runway");
    expect(handle(el, "Ch 2").draggable).toBeFalsy(); // happy-dom has no default for it
    expect(handle(el, "Ch 3").draggable).toBe(true);
    expect(await drag(handle(el, "Ch 6"), rowOf(el, RUNWAY, "Ch 1"), 0.8)).toEqual([]);
    expect(app.vault.raw(INDEX)).toBe(before);
  });

  it("a chapter posted since the runway was drawn stays put", async () => {
    const app = seed();
    const { el } = await mount(app, "runway");
    await app.fileManager.processFrontMatter(app.file(note("Ch 3")) as never, (fm: Record<string, unknown>) => {
      fm["posted"] = "2026-12-03";
    });
    await flushAsync();
    const before = app.vault.raw(INDEX);
    await drag(handle(el, "Ch 3"), rowOf(el, RUNWAY, "Ch 5"), 0.8);
    await drag(handle(el, "Ch 6"), rowOf(el, RUNWAY, "Ch 2"), 0.8);
    expect(app.vault.raw(INDEX)).toBe(before);
  });
});

describe("Runway: Move up and Move down", () => {
  it("one place at a time, through the seam between two arcs", async () => {
    const app = seed();
    const { el, draw } = await mount(app, "runway");
    const step = async (title: string, item: string) => {
      menuOf(rowOf(el, RUNWAY, title)).get(item)!();
      await flushAsync();
      vi.restoreAllMocks();
      draw();
      return drawn(el);
    };
    expect(await step("Ch 5", "Move up")).toBe("[One] Ch 1 Ch 2 === Ch 3 [Two] Ch 5 Ch 4 Ch 6 [Three]");
    expect(await step("Ch 5", "Move up")).toBe("[One] Ch 1 Ch 2 === Ch 3 Ch 5 [Two] Ch 4 Ch 6 [Three]");
    expect(await step("Ch 5", "Move up")).toBe("[One] Ch 1 Ch 2 === Ch 5 Ch 3 [Two] Ch 4 Ch 6 [Three]");
    expect(await step("Ch 3", "Move down")).toBe("[One] Ch 1 Ch 2 === Ch 5 [Two] Ch 3 Ch 4 Ch 6 [Three]");
  });

  it("offered only where there's a place to go", async () => {
    const { el } = await mount(seed(), "runway");
    const moves = (title: string) => {
      const items = [...menuOf(rowOf(el, RUNWAY, title)).keys()].filter((k) => k.startsWith("Move "));
      vi.restoreAllMocks();
      return items;
    };
    expect(moves("Ch 2")).toEqual([]);
    expect(moves("Ch 3")).toEqual(["Move down"]);
    expect(moves("Ch 4")).toEqual(["Move up", "Move down"]);
    expect(moves("Ch 6")).toEqual(["Move up"]);
  });
});

describe("an arc's first chapter dragged where arcs aren't shown", () => {
  const arcs = (app: FakeApp) =>
    ((parseNote(app.vault.raw(INDEX) ?? "").data["inkswell"] as { arcs: { title: string; firstScene?: string }[] }).arcs ?? []).map((a) => a.firstScene ?? null);
  const order = (app: FakeApp) => (parseNote(app.vault.raw(INDEX) ?? "").data["longform"] as { scenes: string[] }).scenes.map((s) => s.slice(3)).join("");

  it("Structure → Tree", async () => {
    const app = seed();
    const { el } = await mount(app, "tree");
    const rows = ".inkswell-outline__row.is-scene";
    await drag(rowOf(el, rows, "Ch 4"), rowOf(el, rows, "Ch 2"), 0.2);
    expect(order(app)).toBe("142356");
    expect(arcs(app)).toEqual(["Ch 1", "Ch 5", null]);
  });

  it("Home, dragged and with Move down", async () => {
    const app = seed();
    const { el, draw } = await mount(app, "home");
    const rows = ".inkswell-scene";
    await drag(rowOf(el, rows, "Ch 4"), rowOf(el, rows, "Ch 2"), 0.2);
    expect(order(app)).toBe("142356");
    expect(arcs(app)).toEqual(["Ch 1", "Ch 5", null]);
    draw();
    menuOf(rowOf(el, rows, "Ch 5")).get("Move down")!();
    await flushAsync();
    expect(order(app)).toBe("142365");
    expect(arcs(app)).toEqual(["Ch 1", "Ch 6", null]);
  });
});
