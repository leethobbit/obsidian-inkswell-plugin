// @vitest-environment happy-dom
/**
 * Inline fields save on `change`, which fires on blur (2026-12 data-safety
 * review #18). Quitting by keyboard, closing the tab with Ctrl/Cmd+W, or a
 * rebuild that takes a focused field off the page fires no blur, so whatever
 * was typed since the field got focus was dropped. Every such teardown now
 * commits the focused field first (`commitFocusedField`), and the quit flush
 * waits for the save that starts (`settleWrites`).
 *
 * main.ts and inkswell-view.ts extend Obsidian classes the shared fake doesn't
 * provide (Plugin, ItemView, …), so this file widens the `obsidian` stub with
 * inert shells (vi.mock below). The methods under test run on prototype
 * instances carrying just the fields they read: no onload / onOpen runs.
 *
 * Browser model (happy-dom fires neither `change` on blur nor `blur` on
 * removal): `typeInto` emulates Chromium for a user-edited field — a real blur
 * fires `change` when the value differs from the value at focus; removal from
 * the DOM fires nothing (as focus-preserve.ts and inkswell-view.ts record).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Component = actual.Component as new () => object;
  class ItemView extends (Component as new () => { register(cb: () => void): void }) {
    app: unknown;
    leaf: unknown;
    containerEl: HTMLElement | null = null;
    contentEl: HTMLElement | null = null;
    constructor(leaf?: { app?: unknown }) {
      super();
      this.leaf = leaf;
      this.app = leaf?.app;
    }
  }
  class Plugin extends (Component as new () => object) {
    app: unknown;
    manifest: unknown;
    constructor(app?: unknown, manifest?: unknown) {
      super();
      this.app = app;
      this.manifest = manifest;
    }
    addCommand(): void {}
    addRibbonIcon(): HTMLElement {
      return document.createElement("div");
    }
    addSettingTab(): void {}
    addStatusBarItem(): HTMLElement {
      return document.createElement("div");
    }
    registerView(): void {}
    async loadData(): Promise<unknown> {
      return undefined;
    }
    async saveData(): Promise<void> {}
  }
  class Inert {
    constructor(..._a: unknown[]) {}
  }
  return {
    ...actual,
    ItemView,
    FileView: ItemView,
    MarkdownView: ItemView,
    Plugin,
    PluginSettingTab: Inert,
    HoverPopover: Inert,
    MarkdownRenderChild: Component,
    Scope: Inert,
    SuggestModal: actual.Modal,
    WorkspaceLeaf: Inert,
    App: Inert,
    getIconIds: () => [],
    setTooltip: () => {},
  };
});

import InkswellPlugin from "../main.ts";
import { InkswellView } from "../src/views/inkswell-view";
import { WritePanel } from "../src/views/write-panel";
import { tagField } from "../src/lib/focus-preserve";
import { preserveUi } from "../src/lib/scroll-preserve";
import { pendingWriteCount, settleWrites, trackWrite } from "../src/lib/pending-writes";
import { writeFrontmatter } from "../src/lib/frontmatter";
import { FakeApp } from "./fakes/fake-app";

beforeAll(() => {
  const node = Node.prototype as unknown as Record<string, unknown>;
  if (!("instanceOf" in node)) {
    Object.defineProperty(Node.prototype, "instanceOf", {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      value(this: Node, cls: any): boolean {
        return this instanceof cls;
      },
      configurable: true,
    });
  }
  if (!("doc" in node)) {
    Object.defineProperty(Node.prototype, "doc", {
      get(this: Node): Document {
        return this.ownerDocument ?? (this as unknown as Document);
      },
      configurable: true,
    });
  }
  type Opts = { cls?: string; text?: string; type?: string; attr?: Record<string, string> };
  const el = Element.prototype as unknown as Record<string, unknown>;
  const define = (name: string, value: unknown) => {
    if (!(name in el)) Object.defineProperty(Element.prototype, name, { value, configurable: true });
  };
  define("createEl", function (this: HTMLElement, tag: string, o: Opts = {}): HTMLElement {
    const child = document.createElement(tag);
    if (o.cls) child.className = o.cls;
    if (o.text) child.textContent = o.text;
    if (o.type) (child as HTMLInputElement).type = o.type;
    for (const [k, v] of Object.entries(o.attr ?? {})) child.setAttribute(k, v);
    this.appendChild(child);
    return child;
  });
  define("createDiv", function (this: HTMLElement, o: Opts = {}): HTMLElement {
    return (this as unknown as { createEl: (t: string, o: Opts) => HTMLElement }).createEl("div", o);
  });
  define("empty", function (this: HTMLElement): void {
    this.replaceChildren();
  });
  define("toggleClass", function (this: HTMLElement, cls: string, on: boolean): void {
    this.classList.toggle(cls, on);
  });
});

/**
 * A text field that saves on `change` (the pattern every inline Inkswell field
 * uses: Next up, Plan sections, Codex profile, scene fields), focused, with
 * `text` typed into it. Chromium semantics: blur after a user edit fires
 * `change`; removal from the DOM fires nothing.
 */
function typeInto(
  parent: HTMLElement,
  text: string,
  opts: { tag?: string; save?: (value: string) => void } = {}
): { field: HTMLTextAreaElement; saved: string[] } {
  const field = document.createElement("textarea");
  if (opts.tag) tagField(field, opts.tag);
  parent.appendChild(field);
  const saved: string[] = [];
  field.onchange = () => (opts.save ? opts.save(field.value) : saved.push(field.value));
  wireBlurChange(field);
  field.focus();
  field.value = text;
  return { field, saved };
}

/** Chromium: a blur after the value changed since focus fires `change`. */
function wireBlurChange(field: HTMLTextAreaElement): void {
  let atFocus = "";
  field.addEventListener("focus", () => (atFocus = field.value));
  field.addEventListener("blur", () => {
    if (field.value !== atFocus) field.dispatchEvent(new Event("change"));
  });
}

/** An InkswellView shell holding `body` (the panel host) inside its contentEl. */
function viewShell(): { view: InkswellView; container: HTMLElement; body: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const content = container.appendChild(document.createElement("div"));
  const body = content.appendChild(document.createElement("div"));
  const view = Object.create(InkswellView.prototype) as InkswellView;
  const v = view as unknown as Record<string, unknown>;
  v.containerEl = container;
  v.contentEl = content;
  v.body = body;
  v.unsubs = [];
  v.write = {
    dispose: async () => {},
    flushBeforeQuit: async () => {},
    flushPendingSave: async () => {},
  };
  v.overview = { dispose: () => {} };
  return { view, container, body };
}

/** A plugin shell running only `flushAllPending`, with `view` as its one Inkswell leaf. */
function pluginShell(view: InkswellView, persist: () => Promise<void> = async () => {}): InkswellPlugin {
  const plugin = Object.create(InkswellPlugin.prototype) as InkswellPlugin;
  const p = plugin as unknown as Record<string, unknown>;
  p.app = { workspace: { getLeavesOfType: () => [{ view }] } };
  p.sprints = { isActive: () => false, finish: () => {} };
  p.tracker = { flushPendingSave: () => {} };
  p.persist = persist;
  p.logSync = { flush: async () => {} };
  return plugin;
}

/** A scene's fields as Write's side column shows them: one tagged synopsis box per scene. */
function scenePanel(saves: string[]) {
  return {
    id: "scene",
    label: "Scene",
    render(host: HTMLElement, file: { path: string } | null) {
      if (!file) return;
      const ta = host.appendChild(document.createElement("textarea"));
      tagField(ta, "scene:synopsis");
      ta.value = `stored synopsis of ${file.path}`;
      ta.onchange = () => saves.push(`${file.path}: ${ta.value}`);
      wireBlurChange(ta);
    },
  };
}

/** A WritePanel shell with a side column showing `scene`'s fields for `path`. */
function writeShell(saves: string[], path = "A.md"): { panel: WritePanel; container: HTMLElement; col: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const col = container.appendChild(document.createElement("div"));
  const panel = Object.create(WritePanel.prototype) as WritePanel;
  const w = panel as unknown as Record<string, unknown>;
  w.container = container;
  w.inspectorHost = col;
  w.focusMode = false;
  w.layout = { sideCollapsed: false };
  w.saveLayout = () => {};
  w.applyLayout = () => {};
  w.renderTopbar = () => {};
  w.rightPanels = [scenePanel(saves)];
  w.activeRightPanel = "scene";
  w.currentFile = { path };
  return { panel, container, col };
}

/** WritePanel's private side-column render, as its in-place paths call it (inside preserveUi). */
function redrawSide(panel: WritePanel, container: HTMLElement): void {
  preserveUi(container, () => (panel as unknown as { renderRightColumn(): void }).renderRightColumn());
}

/** Focus the side column's synopsis box and type into it (no blur yet). */
function typeInSide(col: HTMLElement, text: string): HTMLTextAreaElement {
  const ta = col.querySelector("textarea") as HTMLTextAreaElement;
  ta.focus();
  ta.value = text;
  return ta;
}

describe("inline fields commit before they go (#18)", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("closing the Inkswell tab commits the focused inline field", async () => {
    const { view, container, body } = viewShell();
    const { saved } = typeInto(body, "Fix the bridge scene's timeline");

    await view.onClose();
    container.remove(); // Obsidian detaches the closed leaf's DOM

    expect(saved).toEqual(["Fix the bridge scene's timeline"]);
  });

  it("the quit flush commits a focused inline field", async () => {
    const { view, body } = viewShell();
    const { saved } = typeInto(body, "Next: Mara finds the letter");

    await pluginShell(view).flushAllPending();
    // (the window then closes with the field still focused: no blur, no change)

    expect(saved).toEqual(["Next: Mara finds the letter"]);
  });

  it("the quit flush waits for the field's save before it writes data.json", async () => {
    const { view, body } = viewShell();
    const order: string[] = [];
    typeInto(body, "Next: Mara finds the letter", {
      // An inline field's real save: fire-and-forget, through a tracked vault write.
      save: (value) =>
        void trackWrite(
          new Promise<void>((r) =>
            setTimeout(() => {
              order.push(`saved ${value}`);
              r();
            }, 20)
          )
        ),
    });

    await pluginShell(view, async () => void order.push("persist")).flushAllPending();

    expect(order).toEqual(["saved Next: Mara finds the letter", "persist"]);
  });

  it("hiding Write's side column commits the focused inspector field", () => {
    const saves: string[] = [];
    const { panel, container, col } = writeShell(saves);
    redrawSide(panel, container);
    typeInSide(col, "She lies to the captain here");

    // The `toggle-write-side-panel` command (user-bound hotkey; focus stays in the field).
    panel.toggleSidePanel();

    expect(saves).toEqual(["A.md: She lies to the captain here"]);
  });

  it("entering focus mode commits the field it hides (Next up)", () => {
    const saves: string[] = [];
    const { panel, container } = writeShell(saves);
    const nextUp = container.appendChild(document.createElement("div"));
    const { saved } = typeInto(nextUp, "Tomorrow: the storm");

    panel.toggleFocus();

    expect(saved).toEqual(["Tomorrow: the storm"]);
  });

  it("showing another scene in the side column saves the field to its own scene, not the next one", () => {
    const saves: string[] = [];
    const { panel, container, col } = writeShell(saves, "A.md");
    redrawSide(panel, container);
    typeInSide(col, "A's new synopsis");

    // A hotkey moves Write to scene B (a stream boundary, a chapter jump): the
    // side column is redrawn for B inside preserveUi, with A's box focused.
    (panel as unknown as Record<string, unknown>).currentFile = { path: "B.md" };
    redrawSide(panel, container);

    expect(saves).toEqual(["A.md: A's new synopsis"]);
    // B's box shows B's synopsis: A's text was not carried into it…
    const b = col.querySelector("textarea") as HTMLTextAreaElement;
    expect(b.value).toBe("stored synopsis of B.md");
    // …so leaving it later writes nothing into B.
    b.focus();
    b.blur();
    expect(saves).toEqual(["A.md: A's new synopsis"]);
  });

  it("a refresh of the same scene keeps the field being typed in, unsaved and focused", () => {
    const saves: string[] = [];
    const { panel, container, col } = writeShell(saves, "A.md");
    redrawSide(panel, container);
    typeInSide(col, "still typing");

    redrawSide(panel, container); // a store refresh (Write's update fast path)

    expect(saves).toEqual([]);
    const box = col.querySelector("textarea") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("still typing");
  });

  it("the Home inspector saves a field to its scene before it shows another", () => {
    const { view, body } = viewShell();
    const v = view as unknown as Record<string, unknown>;
    const saves: string[] = [];
    const panel = scenePanel(saves);
    const el = body.appendChild(document.createElement("div"));
    v.inspectorEl = el;
    v.inspector = { render: (host: HTMLElement, file: { path: string } | null) => (host.replaceChildren(), panel.render(host, file)) };
    v.explorer = { setActiveScene: () => {} };
    const update = () => (view as unknown as { updateInspector(): void }).updateInspector();

    v.activeFile = { path: "A.md" };
    update();
    typeInSide(el, "A, revised");
    update(); // the same scene again (active-leaf-change): the field survives
    expect(saves).toEqual([]);
    const box = el.querySelector("textarea") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("A, revised");
    box.value += " twice"; // …and the writer keeps typing in it

    v.activeFile = { path: "B.md" }; // file-open from another tab, by hotkey
    update();
    expect(saves).toEqual(["A.md: A, revised twice"]);
    expect((el.querySelector("textarea") as HTMLTextAreaElement).value).toBe("stored synopsis of B.md");
  });
});

/**
 * A click leaves the field by itself; a command or hotkey doesn't, and the
 * host then held the page back until the writer clicked somewhere.
 */
describe("a page asked for while typing shows at once", () => {
  beforeEach(() => vi.stubGlobal("activeDocument", document));
  afterEach(() => vi.unstubAllGlobals());

  /** A view showing Write, with the pages it draws recorded instead of built. */
  function showing(mode: string): { view: InkswellView; body: HTMLElement; drawn: string[]; asked: string[] } {
    const { view, body } = viewShell();
    const drawn: string[] = [];
    const asked: string[] = [];
    const v = view as unknown as Record<string, unknown> & { mode: string; isEditingInBody(): boolean };
    Object.assign(v, {
      mode,
      renderedMode: mode,
      subtab: {},
      detail: {},
      effectiveSubtab: (m: string) => (m === "plan" ? "overview" : undefined),
      renderActive: () => drawn.push(v.isEditingInBody() ? "held back" : v.mode),
      write: { currentScenePath: () => "S/One.md", selectScene: (path: string) => asked.push(path) },
      structure: { setView: (name: string) => asked.push(name) },
      codex: { setSelected: (path: string) => asked.push(path) },
      customize: { open: (id: string) => asked.push(id) },
    });
    return { view, body, drawn, asked };
  }

  it("leaves the field, which saves it, before another page or sub-tab", () => {
    const { view, body, drawn } = showing("plan");
    const first = typeInto(body, "a logline");
    view.setMode("codex");
    expect(first.saved).toEqual(["a logline"]);
    (view as unknown as { renderedMode: string }).renderedMode = "plan";
    typeInto(body, "more");
    view.setMode("plan", "beats");
    expect(drawn).toEqual(["codex", "plan"]);
  });

  it("does so for a place inside the page you're on", () => {
    const { view, body, drawn, asked } = showing("write");
    const go: (() => void)[] = [
      () => view.openSceneInWrite("S/Two.md"),
      () => view.openSceneInWrite("S/One.md", { from: 1, to: 4 }),
      () => view.openPlanStructure("board"),
      () => view.openCodexEntry("Codex/Ada.md"),
      () => view.openCustomize("statuses"),
    ];
    for (const open of go) {
      typeInto(body, "x");
      open();
    }
    expect(drawn).toEqual(["write", "write", "plan", "codex", "customize"]);
    expect(asked).toEqual(["S/Two.md", "S/One.md", "board", "Codex/Ada.md", "statuses"]);
  });

  it("Write takes a scene the store doesn't list yet when told its book", () => {
    const set = vi.fn();
    const panel = Object.create(WritePanel.prototype) as WritePanel;
    const p = Object.assign(panel as unknown as Record<string, unknown>, {
      store: { findSceneByPath: () => null },
      plugin: { activeProject: { set } },
      selectedScene: "S/One.md",
    });
    panel.selectScene("S/Gone.md");
    expect(p.selectedScene).toBe("S/One.md");
    panel.selectScene("S/New.md", undefined, "Book.md");
    expect([p.selectedScene, p.lastProject, set.mock.calls]).toEqual(["S/New.md", "Book.md", [["Book.md"]]]);
  });

  it("leaves your cursor alone when you're already there", () => {
    const { view, body } = showing("write");
    const { field, saved } = typeInto(body, "x");
    view.setMode("write");
    view.openSceneInWrite("S/One.md");
    expect(document.activeElement).toBe(field);
    expect(saved).toEqual([]);
  });
});

describe("pending writes (what the quit flush waits for)", () => {
  it("settleWrites waits for every tracked write, including one started meanwhile", async () => {
    const done: string[] = [];
    const later = (name: string, ms: number) =>
      new Promise<void>((r) =>
        setTimeout(() => {
          done.push(name);
          r();
        }, ms)
      );
    void trackWrite(later("first", 10).then(() => void trackWrite(later("second", 10))));
    await settleWrites();
    expect(done).toEqual(["first", "second"]);
    expect(pendingWriteCount()).toBe(0);
  });

  it("a failed write still rejects for its caller, and settleWrites doesn't", async () => {
    const failing = trackWrite(Promise.reject(new Error("disk full")));
    await expect(failing).rejects.toThrow("disk full");
    await expect(settleWrites()).resolves.toBeUndefined();
    expect(pendingWriteCount()).toBe(0);
  });

  it("writeFrontmatter is tracked until its write lands", async () => {
    const app = new FakeApp({ "Book/Index.md": "---\nlongform: {}\n---\n" });
    const write = writeFrontmatter(app.asApp(), app.file("Book/Index.md"), (fm) => {
      fm.nextUp = "the storm";
    });
    expect(pendingWriteCount()).toBe(1);
    await settleWrites();
    await write;
    expect(pendingWriteCount()).toBe(0);
    expect(app.vault.raw("Book/Index.md")).toContain("nextUp: the storm");
  });
});
