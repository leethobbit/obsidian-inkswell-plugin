// @vitest-environment happy-dom
/**
 * Codex list / multi-link edits apply to the note's CURRENT value (gotcha 10),
 * keep items the panel can't show, and Quick Codex appends to whatever aliases
 * the note has. From the 2026-12 data-safety audit (#6 #7 #8 #37). The Codex
 * field is rendered through the panel's own renderField; the DOM parts run
 * under happy-dom with Obsidian's DOM helpers polyfilled (as in
 * tests/edit-scene-modal.test.ts).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { parseYaml } from "./fakes/obsidian";

// Quick Codex: capture the modal's options so the test can submit them
// directly (the modal itself is UI; the write under test lives in
// WritePanel.quickCodex's onSubmit).
const quick = vi.hoisted(() => ({ opts: null as null | Record<string, unknown> }));
vi.mock("../src/codex/quick-codex-modal", () => ({
  QuickCodexModal: class {
    constructor(_app: unknown, opts: Record<string, unknown>) {
      quick.opts = opts;
    }
    onClose(): void {}
    open(): void {}
  },
}));

import { CodexPanel } from "../src/codex/codex-panel";
import { getCodexEntities } from "../src/codex/codex-store";
import { readProfile, resolveProfileFields } from "../src/codex/codex-profile";
import { WritePanel } from "../src/views/write-panel";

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
  define("setText", function (this: HTMLElement, text: string): void {
    this.textContent = text;
  });
  define("setCssProps", function (this: HTMLElement, props: Record<string, string>): void {
    for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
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

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const SETTINGS = { customCategories: [], categoryOverrides: {}, baseFolder: "Inkswell" };

function fakePlugin(): unknown {
  return {
    settings: SETTINGS,
    store: { getProjects: () => [], getProject: () => undefined },
    selfWrites: { mark: () => {} },
    activeProject: { get: () => null },
  };
}

function fm(app: FakeApp, path: string): Record<string, unknown> {
  const raw = app.vault.raw(path) ?? "";
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? (parseYaml(m[1]) as Record<string, unknown>) : {};
}

/**
 * Render ONE field of the Codex detail pane exactly the way CodexPanel does
 * (its private renderField: same save/updateList closures). The panel has no
 * list/detail element, so its post-save refreshPanes() is a no-op — which is
 * the state the host leaves it in while a body input has focus (renderActive
 * defers the rebuild while isEditingInBody(); a sync notify is not a self-write).
 */
function renderCodexField(app: FakeApp, path: string, key: string): HTMLElement {
  const panel = new CodexPanel(app.asApp(), fakePlugin() as never);
  const entities = getCodexEntities(app.asApp());
  const entity = entities.find((e) => e.path === path);
  if (!entity) throw new Error(`no entity ${path}`);
  const { fields } = resolveProfileFields(app.asApp(), SETTINGS as never, entity.category);
  const field = fields.find((f) => f.key === key);
  if (!field) throw new Error(`no field ${key}`);
  const profile = readProfile(app.asApp(), app.file(path), fields);
  const host = document.createElement("div");
  document.body.appendChild(host);
  (panel as unknown as {
    renderField: (...a: unknown[]) => void;
  }).renderField(host, app.file(path), entity, fields, field, profile, entities);
  return host;
}

// ---------------------------------------------------------------------------
// codex-list-edits-from-render-snapshot
// ---------------------------------------------------------------------------

describe("codex-list-edits-from-render-snapshot (#6 #37)", () => {
  const ANNA = "Codex/Anna.md";

  it("an alias synced in after render survives the next alias add", async () => {
    const app = new FakeApp({
      [ANNA]: "---\ncodex: character\naliases:\n  - Annie\n---\nBody.\n",
    });
    const host = renderCodexField(app, ANNA, "aliases");

    // Sync delivers the alias the writer added on another device. The host
    // defers the Codex rebuild (focus is in the alias add input).
    await app.vault.modify(
      app.file(ANNA) as never,
      "---\ncodex: character\naliases:\n  - Annie\n  - Nan\n---\nBody.\n"
    );

    // The writer adds "Ann" (Add button — the Android path).
    const input = host.querySelector<HTMLInputElement>('[data-inkswell-field="codex:aliases-add"]');
    if (!input) throw new Error("no alias input");
    input.value = "Ann";
    const add = input.parentElement?.querySelector("button");
    if (!add) throw new Error("no add button");
    add.click();
    await flushAsync();

    expect(fm(app, ANNA)["aliases"]).toEqual(["Annie", "Nan", "Ann"]);
  });

  it("removing one relationship chip keeps a relationship synced in after render", async () => {
    const app = new FakeApp({
      [ANNA]: '---\ncodex: character\nrelationships:\n  - "[[Boris]]"\n---\n',
      "Codex/Boris.md": "---\ncodex: character\n---\n",
      "Codex/Cara.md": "---\ncodex: character\n---\n",
    });
    const host = renderCodexField(app, ANNA, "relationships");

    await app.vault.modify(
      app.file(ANNA) as never,
      '---\ncodex: character\nrelationships:\n  - "[[Boris]]"\n  - "[[Cara|sister]]"\n---\n'
    );

    // × on Boris's chip.
    const x = host.querySelector<HTMLElement>(".inkswell-chip .inkswell-chip__x");
    if (!x) throw new Error("no chip ×");
    x.click();
    await flushAsync();

    expect(fm(app, ANNA)["relationships"]).toEqual(["[[Cara|sister]]"]);
  });
});

// ---------------------------------------------------------------------------
// coerce-drops-list-items-then-rewrites
// ---------------------------------------------------------------------------

describe("coerce-drops-list-items-then-rewrites (#7)", () => {
  it("picking a relationship keeps a hand-typed unquoted [[link]] item", async () => {
    const ANNA = "Codex/Anna.md";
    const app = new FakeApp({
      // The common hand-typed mistake: an unquoted wikilink, which YAML parses
      // as a nested flow sequence, not a link string.
      [ANNA]: "---\ncodex: character\nrelationships:\n  - [[Boris]]\n---\n",
      "Codex/Boris.md": "---\ncodex: character\n---\n",
      "Codex/Cara.md": "---\ncodex: character\n---\n",
    });
    // Precondition: how YAML reads it — the ITEM is the nested sequence [["Boris"]].
    expect(fm(app, ANNA)["relationships"]).toEqual([[["Boris"]]]);

    const host = renderCodexField(app, ANNA, "relationships");
    const select = host.querySelector<HTMLSelectElement>('[data-inkswell-field="codex:relationships-add"]');
    if (!select) throw new Error("no add-link select");
    select.value = "Cara";
    select.dispatchEvent(new Event("change"));
    await flushAsync();

    const yamlText = (app.vault.raw(ANNA) ?? "").split("\n---")[0];
    expect(yamlText).toContain("Cara");
    // The writer's own Boris entry is kept, as the quoted link it meant.
    expect(yamlText).toContain("Boris");
    expect(fm(app, ANNA)["relationships"]).toEqual(["[[Boris]]", "[[Cara]]"]);
  });
});

// ---------------------------------------------------------------------------
// quick-codex-alias-drops-scalar-aliases
// ---------------------------------------------------------------------------

describe("quick-codex-alias-drops-scalar-aliases (#8)", () => {
  const SCENE = "Book/Scenes/One.md";
  const DOC = "Anna's hat was red.";

  async function runQuickCodex(app: FakeApp, name: string): Promise<void> {
    quick.opts = null;
    const view = {
      composing: false,
      state: {
        selection: { main: { from: 0, to: 6, head: 6 } }, // "Anna's"
        doc: { toString: () => DOC },
      },
      dispatch: vi.fn(),
      focus: vi.fn(),
    };
    const self = {
      app: app.asApp(),
      editor: view,
      currentFile: app.file(SCENE),
      editorToken: 1,
      suppressBlurSave: false,
      store: { getProjects: () => [], getProject: () => undefined },
      plugin: {
        settings: SETTINGS,
        activeProject: { get: () => null },
        selfWrites: { mark: () => {} },
        lastQuickCodexType: null,
      },
    };
    (WritePanel.prototype as unknown as { quickCodex: () => void }).quickCodex.call(self);
    const opts = quick.opts as null | { onSubmit: (r: unknown) => Promise<void> };
    if (!opts) throw new Error("Quick Codex modal not opened");
    await opts.onSubmit({ name, categoryId: "character", addAlias: true });
    await flushAsync();
  }

  it("adding an alias keeps an existing scalar `aliases: Annie`", async () => {
    const app = new FakeApp({
      [SCENE]: `${DOC}\n`,
      "Codex/Anna.md": "---\ncodex: character\naliases: Annie\n---\n",
    });
    await runQuickCodex(app, "Anna");
    const aliases = fm(app, "Codex/Anna.md")["aliases"];
    expect(aliases).toEqual(["Annie", "Anna's"]);
  });

  it("adding an alias keeps an existing numeric alias", async () => {
    const app = new FakeApp({
      [SCENE]: `${DOC}\n`,
      "Codex/Anna.md": "---\ncodex: character\naliases:\n  - 1984\n---\n",
    });
    await runQuickCodex(app, "Anna");
    const aliases = fm(app, "Codex/Anna.md")["aliases"] as unknown[];
    expect(aliases.map(String)).toEqual(["1984", "Anna's"]);
  });
});
