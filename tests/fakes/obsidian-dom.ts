/**
 * Obsidian's DOM helpers (createEl, empty, addClass, instanceOf…) for panel
 * tests under happy-dom, which has none of them. Call from `beforeAll` in a
 * `// @vitest-environment happy-dom` file. Only defines what's missing.
 */

type Opts = { cls?: string; text?: string; type?: string; value?: string; attr?: Record<string, string> };

export function installObsidianDom(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (!("activeDocument" in g)) g["activeDocument"] = document;

  const node = Node.prototype as unknown as Record<string, unknown>;
  if (!("instanceOf" in node)) {
    Object.defineProperty(Node.prototype, "instanceOf", {
      value(this: Node, cls: new (...args: never[]) => unknown): boolean {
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
  define("setCssProps", function (this: HTMLElement, props: Record<string, string>): void {
    for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
  });
  define("appendText", function (this: HTMLElement, text: string): void {
    this.append(text);
  });
  define("setText", function (this: HTMLElement, text: string): void {
    this.textContent = text;
  });
}
