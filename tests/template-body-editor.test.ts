// @vitest-environment happy-dom
/**
 * Customize's template-body box (a codex type's starter content, the scene
 * template) must never write over the note with text read when the box was
 * drawn (2026-12 data-safety review #42). The box saves only over the body it
 * was loaded from; a note changed since ("Open template note", or Sync) keeps
 * its version, and the box's text goes to the Inkswell conflicts folder.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { renderTemplateBodyEditor } from "../src/customize/template-body-editor";
import { readTemplateBody, writeTemplateBody } from "../src/codex/codex-template-io";
import { CONFLICT_FOLDER } from "../src/lib/conflict-backup";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { capturedNotices } from "./fakes/obsidian";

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
  type Create = { createEl: (t: string, o: Opts) => HTMLElement };
  define("createDiv", function (this: HTMLElement, o: Opts = {}): HTMLElement {
    return (this as unknown as Create).createEl("div", o);
  });
  define("createSpan", function (this: HTMLElement, o: Opts = {}): HTMLElement {
    return (this as unknown as Create).createEl("span", o);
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

beforeEach(() => {
  document.body.innerHTML = "";
  capturedNotices.length = 0;
});

const FM = "---\nscene-fields: []\n---\n";

/** The box for template `path` (each test its own note: the editor remembers bodies per path). */
async function setup(path: string, body = "## Goal\n\n## Conflict\n") {
  const app = new FakeApp({ [path]: `${FM}${body}` });
  const host = document.body.appendChild(document.createElement("div"));
  const ctx = {
    app: app.asApp(),
    plugin: {},
    target: null,
    setTarget: () => {},
    cards: { isOpen: () => true, setOpen: () => {} },
    markSelfWrite: () => {},
    rerender: () => {},
  };
  const draw = () =>
    renderTemplateBodyEditor(host, ctx as never, {
      file: app.file(path),
      create: async () => app.file(path),
      fieldKey: "customize:scene:body",
      hint: "",
      noneText: "",
    });
  draw();
  await flushAsync();
  const box = () => host.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
  /** The writer changes the box and tabs away. */
  const type = async (text: string) => {
    box().value = text;
    box().dispatchEvent(new Event("change"));
    await flushAsync();
  };
  const backups = () => app.vault.getFiles().filter((f) => f.path.startsWith(`${CONFLICT_FOLDER}/`));
  return { app, host, draw, box, type, backups, note: () => app.vault.raw(path) ?? "" };
}

describe("template body box (#42)", () => {
  it("an edit made after the note was edited elsewhere keeps that edit", async () => {
    const s = await setup("T/Stale.md");
    expect(s.box().value).toContain("## Conflict");

    // "Open template note": the writer adds a section in the note's own tab
    // (or Sync delivers another device's edit). Nothing re-renders Customize.
    await s.app.vault.modify(s.app.file("T/Stale.md"), `${FM}## Goal\n\n## Conflict\n\n## Stakes\n`);
    // Back in Customize, the writer tweaks the (stale) box and tabs away.
    await s.type(s.box().value.replace("## Goal", "## Scene goal"));

    expect(s.note()).toBe(`${FM}## Goal\n\n## Conflict\n\n## Stakes\n`);
    // …and the box's text isn't lost: it's in the conflicts folder, the box
    // shows the note again, and a notice says where the text went.
    const [backup] = s.backups();
    expect(backup).toBeDefined();
    expect(s.app.vault.raw(backup.path)).toBe("## Scene goal\n\n## Conflict\n");
    expect(s.box().value).toContain("## Stakes");
    expect(capturedNotices.some((n) => n.includes(backup.path))).toBe(true);
  });

  it("edits with nothing changed elsewhere are saved, one after another", async () => {
    const s = await setup("T/Plain.md");
    await s.type("## Goal\n\n## Conflict\n\n## Outcome\n");
    expect(s.note()).toBe(`${FM}## Goal\n\n## Conflict\n\n## Outcome\n`);
    await s.type("## Goal\n\n## Outcome\n");
    expect(s.note()).toBe(`${FM}## Goal\n\n## Outcome\n`);
    expect(s.backups()).toHaveLength(0);
  });

  it("an unedited box shows the note's newer text when the writer comes back to it", async () => {
    const s = await setup("T/Refresh.md");
    await s.app.vault.modify(s.app.file("T/Refresh.md"), `${FM}## Goal\n\n## Stakes\n`);

    s.box().dispatchEvent(new Event("focus"));
    await flushAsync();
    expect(s.box().value).toBe("## Goal\n\n## Stakes\n");
    // …and an edit from there saves normally.
    await s.type("## Goal\n\n## Stakes\n\n## Cost\n");
    expect(s.note()).toBe(`${FM}## Goal\n\n## Stakes\n\n## Cost\n`);
  });

  it("coming back to a box with unsaved text leaves the text alone", async () => {
    const s = await setup("T/Typed.md");
    s.box().value = "## Goal (typing)\n";
    await s.app.vault.modify(s.app.file("T/Typed.md"), `${FM}## Other\n`);

    s.box().dispatchEvent(new Event("focus"));
    await flushAsync();
    expect(s.box().value).toBe("## Goal (typing)\n");
  });

  it("text carried over a re-render keeps the body it was typed against", async () => {
    const s = await setup("T/Rebuilt.md");
    await s.app.vault.modify(s.app.file("T/Rebuilt.md"), `${FM}## Goal\n\n## Stakes\n`);
    // Customize re-renders while the writer types: the rebuilt box gets the
    // live text back (preserveFocus) before its own read of the note lands.
    s.host.replaceChildren();
    s.draw();
    s.box().value = "## Goal\n\n## Conflict\n\n## Typed\n";
    await flushAsync();

    await s.type(s.box().value);
    expect(s.note()).toBe(`${FM}## Goal\n\n## Stakes\n`);
    expect(s.backups()).toHaveLength(1);
  });

  it("a note with Windows line endings still saves (the box's text has \\n)", async () => {
    const s = await setup("T/Crlf.md", "## Goal\r\n\r\n## Conflict\r\n");
    await s.type("## Goal\n\n## Conflict\n\n## Outcome\n");
    expect(s.note()).toContain("## Outcome");
    expect(s.backups()).toHaveLength(0);
  });
});

describe("writeTemplateBody with an expected body", () => {
  it("writes only while the note still has the expected body", async () => {
    const app = new FakeApp({ "T/W.md": `${FM}Old\n` });
    const file = app.file("T/W.md");
    expect(await writeTemplateBody(app.asApp(), file, "New\n", "Old\n")).toEqual({ written: true });
    expect(await readTemplateBody(app.asApp(), file)).toBe("New\n");

    expect(await writeTemplateBody(app.asApp(), file, "Mine\n", "Old\n")).toEqual({ written: false, found: "New\n" });
    expect(app.vault.raw("T/W.md")).toBe(`${FM}New\n`);
  });
});
