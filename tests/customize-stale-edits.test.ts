// @vitest-environment happy-dom
/**
 * Customize editors must apply each edit to what is stored when it's saved,
 * never to the snapshot the editor was drawn from (2026-12 data-safety review
 * #34). The handlers of a render outlive the save that re-renders it: on touch,
 * leaving a field and tapping "Add" fire back to back, and "Add"'s dialog (or
 * a row menu, or a confirm) closes later on the old render's closure. Saving
 * that render's list over the stored one undid the edit made just before.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "obsidian";

// Customize editors open a text prompt (a modal) for "Add …"; the test answers it.
const prompt = vi.hoisted(() => ({ answer: null as string | null, delayMs: 0 }));
vi.mock("../src/scenes/scene-actions", async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>();
  return {
    ...orig,
    promptText: async () => {
      await new Promise((r) => setTimeout(r, prompt.delayMs));
      return prompt.answer;
    },
  };
});

import { renderOverrideEditor } from "../src/customize/override-editor";
import { renderFieldSpecEditor } from "../src/customize/field-spec-editor";
import { beatTemplatesSection } from "../src/customize/sections/beat-templates";
import { SPEC_AUDIT_STORY } from "../src/settings/overridable-lists";
import { STORY_CHECKPOINTS } from "../src/revisions/audit";
import { humanizeKey } from "../src/codex/profile-schema";
import { SCENE_FIELDS_KEY, SCENE_RESERVED_KEYS } from "../src/scenes/scene-fields";
import { resolveSceneFields } from "../src/scenes/scene-template-io";
import type { BeatTemplateDef } from "../src/outliner/custom-templates";
import { FakeApp, flushAsync } from "./fakes/fake-app";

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
  type Opts = { cls?: string; text?: string; type?: string; value?: string; attr?: Record<string, string> };
  const el = Element.prototype as unknown as Record<string, unknown>;
  const define = (name: string, value: unknown) => {
    if (!(name in el)) Object.defineProperty(Element.prototype, name, { value, configurable: true });
  };
  define("createEl", function (this: HTMLElement, tag: string, o: Opts = {}): HTMLElement {
    const child = document.createElement(tag);
    if (o.cls) child.className = o.cls;
    if (o.text) child.textContent = o.text;
    if (o.type) (child as HTMLInputElement).type = o.type;
    if (o.value !== undefined) (child as HTMLInputElement).value = o.value;
    for (const [k, v] of Object.entries(o.attr ?? {})) child.setAttribute(k, v);
    this.appendChild(child);
    return child;
  });
  type Create = { createEl: (t: string, o: Opts) => HTMLElement };
  define("createDiv", function (this: HTMLElement, o: Opts = {}): HTMLElement {
    return (this as unknown as Create).createEl("div", o);
  });
  define("createSpan", function (this: HTMLElement, o: Opts = {}): HTMLElement {
    return (this as unknown as Create).createEl("span", o);
  });
  define("empty", function (this: HTMLElement): void {
    this.replaceChildren();
  });
  define("addClass", function (this: HTMLElement, ...cls: string[]): void {
    this.classList.add(...cls);
  });
  define("removeClass", function (this: HTMLElement, ...cls: string[]): void {
    this.classList.remove(...cls);
  });
  define("removeClasses", function (this: HTMLElement, cls: string[]): void {
    this.classList.remove(...cls);
  });
  define("toggleClass", function (this: HTMLElement, cls: string, on: boolean): void {
    this.classList.toggle(cls, on);
  });
  define("setText", function (this: HTMLElement, text: string): void {
    this.textContent = text;
  });
  define("appendText", function (this: HTMLElement, text: string): void {
    this.appendChild(document.createTextNode(text));
  });
  if (!("win" in el)) {
    Object.defineProperty(Element.prototype, "win", {
      get(): Window {
        return window;
      },
      configurable: true,
    });
  }
});

/** The dialogs the editors opened (Add field…, Add beat, Rename), newest last. */
let opened: Modal[] = [];
beforeEach(() => {
  document.body.innerHTML = "";
  opened = [];
  vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: Modal) {
    opened.push(this);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A Customize section context over `plugin`, re-rendering with `draw`. */
function sectionCtx(plugin: unknown, app = new FakeApp().asApp(), draw: () => void = () => {}) {
  return {
    app,
    plugin,
    target: null as string | null,
    setTarget: () => {},
    cards: { isOpen: () => true, setOpen: () => {} },
    markSelfWrite: () => {},
    rerender: () => draw(),
  };
}

function field<T extends HTMLElement>(host: HTMLElement, tag: string): T {
  const el = host.querySelector<T>(`[data-inkswell-field="${tag}"]`);
  expect(el).not.toBeNull();
  return el as T;
}

/** The writer changes a field and leaves it: its `change` fires. */
function edit(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("change"));
}

describe("override editor (#34)", () => {
  function setup() {
    const settings = { listOverrides: {} as Record<string, unknown> };
    const plugin = {
      settings,
      // data.json write: real I/O, so it finishes after the tap's click handler ran.
      saveSettings: () => new Promise<void>((r) => setTimeout(r, 5)),
    };
    const host = document.body.appendChild(document.createElement("div"));
    const opts = {
      listId: "audit.story" as const,
      spec: SPEC_AUDIT_STORY,
      shipped: STORY_CHECKPOINTS,
      allowAdd: true,
      noun: "checkpoint" as const,
    };
    const ctx = sectionCtx(plugin, undefined, () => {
      host.replaceChildren();
      renderOverrideEditor(host, ctx as never, opts);
    });
    renderOverrideEditor(host, ctx as never, opts);
    const stored = () =>
      settings.listOverrides["audit.story"] as { labels?: Record<string, string>; added?: { label: string }[] };
    return { host, stored };
  }

  it("renaming a checkpoint then tapping 'Add checkpoint' keeps the rename", async () => {
    const { host, stored } = setup();
    const first = STORY_CHECKPOINTS[0];
    const label = field<HTMLInputElement>(host, `customize:audit.story:label:${first.id}`);
    const add = host.querySelector<HTMLButtonElement>(".inkswell-listedit__foot button");
    expect(add).not.toBeNull();

    // Touch: tapping the Add button blurs the label input (its `change` fires)
    // and dispatches the button's click right after, in the same gesture.
    prompt.answer = "Theme lands in the last act";
    prompt.delayMs = 30; // the writer types the new checkpoint's name
    edit(label, "Premise holds up");
    (add as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 80));

    expect(stored()?.added?.map((a) => a.label)).toContain("Theme lands in the last act");
    expect(stored()?.labels?.[first.id]).toBe("Premise holds up");
  });

  it("two renames from one render both stay", async () => {
    const { host, stored } = setup();
    const [a, b] = STORY_CHECKPOINTS;
    const labelA = field<HTMLInputElement>(host, `customize:audit.story:label:${a.id}`);
    const labelB = field<HTMLInputElement>(host, `customize:audit.story:label:${b.id}`);

    edit(labelA, "First, renamed");
    edit(labelB, "Second, renamed"); // before the first save re-rendered the list
    await new Promise((r) => setTimeout(r, 30));

    expect(stored()?.labels).toMatchObject({ [a.id]: "First, renamed", [b.id]: "Second, renamed" });
  });
});

describe("field spec editor (#34)", () => {
  const TPL = "Inkswell/Templates/Scene.md";

  it("renaming a field then adding one through 'Add field…' keeps the rename", async () => {
    const app = new FakeApp({ [TPL]: "---\nscene-fields:\n  mood: text\n  weather: text\n---\n## Goal\n" });
    const settings = { baseFolder: "Inkswell", customCategories: [], categoryOverrides: {} };
    const host = document.body.appendChild(document.createElement("div"));
    const draw = () => {
      host.replaceChildren();
      renderFieldSpecEditor(host, ctx as never, {
        keyPrefix: "test:scene-fields",
        template: app.file(TPL),
        fields: () => resolveSceneFields(app.asApp(), settings),
        ensureTemplate: async () => app.file(TPL),
        specKey: SCENE_FIELDS_KEY,
        reserved: SCENE_RESERVED_KEYS,
        defaultLabel: humanizeKey,
        kinds: ["text", "textarea"],
        emptyText: "",
        reset: { label: "Reset", confirm: "" },
        add: { labelDesc: "" },
      });
    };
    const ctx = sectionCtx({ settings }, app.asApp(), draw);
    draw();

    const label = field<HTMLInputElement>(host, "test:scene-fields:label:mood");
    const add = host.querySelector<HTMLButtonElement>(".inkswell-listedit__foot button");
    edit(label, "Atmosphere");
    (add as HTMLButtonElement).click(); // same gesture: the old render's button
    expect(opened).toHaveLength(1);
    await flushAsync();
    // The writer fills in the dialog and submits it later.
    const dialog = opened[0] as unknown as { opts: { onAdd(row: unknown): void } };
    dialog.opts.onAdd({ id: "stakes", key: "stakes", label: "Stakes", kind: "text" });
    await flushAsync();

    const fields = resolveSceneFields(app.asApp(), settings);
    expect(fields.map((f) => f.key)).toEqual(["mood", "weather", "stakes"]);
    expect(fields.find((f) => f.key === "mood")?.label).toBe("Atmosphere");
  });
});

describe("beat template page (#34)", () => {
  function setup() {
    const template: BeatTemplateDef = {
      id: "mine",
      name: "Mine",
      beats: [
        { id: "opening", name: "Opening", blurb: "", position: 0 },
        { id: "ending", name: "Ending", blurb: "", position: 1 },
      ],
    };
    const settings = { customBeatTemplates: [template] };
    const plugin = { settings, saveSettings: () => new Promise<void>((r) => setTimeout(r, 5)) };
    const host = document.body.appendChild(document.createElement("div"));
    const ctx = sectionCtx(plugin, undefined, () => {
      host.replaceChildren();
      beatTemplatesSection.render(host, ctx as never);
    });
    ctx.target = "mine";
    beatTemplatesSection.render(host, ctx as never);
    const stored = () => settings.customBeatTemplates[0];
    return { host, stored };
  }

  it("editing a beat's purpose then renaming the template keeps the purpose", async () => {
    const { host, stored } = setup();
    const purpose = field<HTMLInputElement>(host, "customize:beats:mine:blurb:opening");
    const rename = host.querySelector<HTMLButtonElement>(".inkswell-customize__typehead button");

    edit(purpose, "Hook the reader");
    (rename as HTMLButtonElement).click();
    const dialog = opened[0] as unknown as { onRename(name: string): Promise<void> };
    await dialog.onRename("Mine, revised");
    await new Promise((r) => setTimeout(r, 20));

    expect(stored().name).toBe("Mine, revised");
    expect(stored().beats.find((b) => b.id === "opening")?.blurb).toBe("Hook the reader");
  });

  it("editing a beat's purpose then adding a beat keeps the purpose", async () => {
    const { host, stored } = setup();
    const purpose = field<HTMLInputElement>(host, "customize:beats:mine:blurb:ending");
    const add = host.querySelector<HTMLButtonElement>(".inkswell-listedit__foot button");

    edit(purpose, "Pay it off");
    (add as HTMLButtonElement).click();
    const dialog = opened[0] as unknown as { onAdd(name: string, blurb: string): void };
    dialog.onAdd("Midpoint", "Turn it around");
    await new Promise((r) => setTimeout(r, 20));

    expect(stored().beats.map((b) => b.name)).toEqual(["Opening", "Ending", "Midpoint"]);
    expect(stored().beats.find((b) => b.name === "Ending")?.blurb).toBe("Pay it off");
  });

  it("an edit from a render that predates a beat's rename still lands on that beat", async () => {
    const { host, stored } = setup();
    const name = field<HTMLInputElement>(host, "customize:beats:mine:name:opening");
    const purpose = field<HTMLInputElement>(host, "customize:beats:mine:blurb:opening");

    edit(name, "Cold open"); // its id becomes cold-open
    edit(purpose, "Start in motion"); // the same render's purpose box
    await new Promise((r) => setTimeout(r, 20));

    expect(stored().beats[0]).toMatchObject({ id: "cold-open", name: "Cold open", blurb: "Start in motion" });
  });
});
