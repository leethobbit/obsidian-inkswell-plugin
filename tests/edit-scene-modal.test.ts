// @vitest-environment happy-dom
/**
 * #79 — the Edit scene modal must show a chip as soon as it's picked (and drop
 * it as soon as it's removed), not only after the modal closes. The chip
 * fields draw from the saved value, so the modal re-renders its form on the
 * scene's metadataCache `changed` event, like the Scene inspector does.
 *
 * Runs under happy-dom with Obsidian's DOM helpers polyfilled, against the
 * in-memory FakeApp (whose vault fires metadataCache `changed` on modify).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EditSceneModal } from "../src/scenes/edit-scene-modal";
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

const SCENE = "Book/Scenes/Opening.md";

function setup(characters: string[] = []) {
  const chars = characters.length ? `characters:\n${characters.map((c) => `  - "${c}"`).join("\n")}\n` : "";
  const app = new FakeApp({
    [SCENE]: `---\n${chars}---\nThe scene body.\n`,
    "Codex/Anna.md": "---\ncodex: character\n---\n",
    "Codex/Boris.md": "---\ncodex: character\n---\n",
  });
  const modal = new EditSceneModal(app.asApp(), app.file(SCENE));
  document.body.appendChild(modal.containerEl);
  modal.onOpen();
  return { app, modal };
}

/** Chip texts in the Characters row (the × is a child span; strip it). */
function chips(modal: EditSceneModal): string[] {
  const row = characterRow(modal);
  return Array.from(row.querySelectorAll(".inkswell-chip")).map((c) =>
    (c.firstChild?.textContent ?? "").trim()
  );
}

function characterRow(modal: EditSceneModal): HTMLElement {
  const picker = modal.contentEl.querySelector('[data-inkswell-field="scene:characters-add"]');
  const chip = modal.contentEl.querySelector(".inkswell-chip");
  const anchor = picker ?? chip;
  if (!anchor) throw new Error("no Characters row");
  return anchor.closest(".inkswell-inspector__field") as HTMLElement;
}

function picker(modal: EditSceneModal): HTMLSelectElement | null {
  return modal.contentEl.querySelector<HTMLSelectElement>('[data-inkswell-field="scene:characters-add"]');
}

let open: EditSceneModal | null = null;
afterEach(() => {
  open?.onClose();
  open = null;
  document.body.replaceChildren();
});

describe("Edit scene modal chips (#79)", () => {
  it("shows a picked character at once and drops it from the menu", async () => {
    const { app, modal } = setup();
    open = modal;
    expect(chips(modal)).toEqual([]);

    const add = picker(modal);
    if (!add) throw new Error("no picker");
    add.value = "Anna";
    add.dispatchEvent(new Event("change"));
    await flushAsync();

    expect(app.vault.raw(SCENE)).toContain("[[Anna]]");
    expect(chips(modal)).toEqual(["Anna"]);
    const options = Array.from(picker(modal)?.options ?? []).map((o) => o.value);
    expect(options).toEqual(["", "Boris"]);
    expect(picker(modal)?.value).toBe("");
  });

  it("removes a chip at once when its × is clicked", async () => {
    const { app, modal } = setup(["[[Anna]]", "[[Boris]]"]);
    open = modal;
    expect(chips(modal)).toEqual(["Anna", "Boris"]);

    const x = characterRow(modal).querySelector<HTMLElement>(".inkswell-chip .inkswell-chip__x");
    x?.click();
    await flushAsync();

    expect(app.vault.raw(SCENE)).not.toContain("[[Anna]]");
    expect(chips(modal)).toEqual(["Boris"]);
  });

  it("rebuilds only for its own scene", async () => {
    const { app, modal } = setup();
    open = modal;
    const row = characterRow(modal);

    await app.vault.modify(app.file("Codex/Anna.md"), "---\ncodex: character\nrole: lead\n---\n");
    await flushAsync();
    expect(characterRow(modal)).toBe(row); // untouched: same node

    await app.vault.modify(app.file(SCENE), '---\ncharacters:\n  - "[[Anna]]"\n---\nBody.\n');
    await flushAsync();
    expect(characterRow(modal)).not.toBe(row);
    expect(chips(modal)).toEqual(["Anna"]);
  });

  it("stops listening once closed", () => {
    const { app, modal } = setup();
    const offref = vi.spyOn(app.metadataCache, "offref");
    modal.onClose();
    expect(offref).toHaveBeenCalledTimes(1);
    expect(modal.contentEl.childElementCount).toBe(0);
  });
});
