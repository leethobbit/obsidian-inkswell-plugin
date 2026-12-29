/**
 * Test stand-in for the `obsidian` module (wired via `resolve.alias` in
 * vitest.config.mjs). The real `obsidian` npm package is types-only — there is
 * no runtime to import in vitest — so impure src modules were previously
 * untestable. This stub provides just enough runtime for them: the file-tree
 * classes (`instanceof` works because src and tests resolve to this same
 * module), Component lifecycle, YAML helpers (backed by the `yaml` package —
 * nested `longform.scenes` arrays must parse faithfully), and no-op UI shells.
 *
 * The in-memory vault/app implementation lives beside this in fake-app.ts.
 */

import * as YAML from "yaml";

// --- File tree -----------------------------------------------------------------

export class TAbstractFile {
  path = "";
  name = "";
  parent: TFolder | null = null;
}

export class TFile extends TAbstractFile {
  basename = "";
  extension = "";
  stat = { ctime: 0, mtime: 0, size: 0 };
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];
  isRoot(): boolean {
    return this.path === "/";
  }
}

// --- Component lifecycle ---------------------------------------------------------

export class Component {
  private _loaded = false;
  private _children: Component[] = [];
  private _cleanups: Array<() => void> = [];

  load(): void {
    if (this._loaded) return;
    this._loaded = true;
    this.onload();
    for (const c of this._children) c.load();
  }

  unload(): void {
    if (!this._loaded) return;
    this._loaded = false;
    for (const c of this._children) c.unload();
    for (const fn of this._cleanups) fn();
    this._cleanups = [];
    this.onunload();
  }

  onload(): void {}
  onunload(): void {}

  addChild<T extends Component>(child: T): T {
    this._children.push(child);
    if (this._loaded) child.load();
    return child;
  }

  register(cb: () => void): void {
    this._cleanups.push(cb);
  }

  /** Event refs from the fake emitters are `{ detach() }`; detach on unload. */
  registerEvent(ref: unknown): void {
    const r = ref as { detach?: () => void } | undefined;
    if (r?.detach) this._cleanups.push(() => r.detach?.());
  }

  registerDomEvent(): void {}
  registerInterval(id: number): number {
    return id;
  }
}

/** A view shell: `contentEl` is a plain detached div; nothing is ever attached. */
export class ItemView extends Component {
  app: unknown;
  containerEl: HTMLElement;
  contentEl: HTMLElement;
  constructor(public leaf: { app?: unknown }) {
    super();
    this.app = leaf.app;
    this.containerEl = document.createElement("div");
    this.contentEl = this.containerEl.appendChild(document.createElement("div"));
  }
}

export class FileView extends ItemView {
  file: unknown = null;
}

// --- Notices (collected so tests can assert user-facing errors) -----------------

export const capturedNotices: string[] = [];
/** Messages of notices opened with timeout 0 (they stay until the user closes them). */
export const stickyNotices: string[] = [];

export class Notice {
  constructor(message: string, timeout?: number) {
    capturedNotices.push(message);
    if (timeout === 0) stickyNotices.push(message);
  }
  hide(): void {}
}

// --- YAML / path helpers ---------------------------------------------------------

export function parseYaml(text: string): unknown {
  return YAML.parse(text);
}

/** Obsidian's own options (`Ca` in the 1.15.1 bundle, exported as stringifyYaml). */
export function stringifyYaml(obj: unknown): string {
  return YAML.stringify(obj, null, { nullStr: "", lineWidth: 0, aliasDuplicateObjects: false });
}

/** Mirrors Obsidian's normalizePath: forward slashes, collapsed, no edge slashes. */
export function normalizePath(path: string): string {
  const cleaned = path
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  return cleaned === "" ? "/" : cleaned;
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => unknown,
  wait = 0,
  _resetTimer = false
): ((...args: A) => void) & { cancel(): void; run(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: A | null = null;
  const debounced = (...args: A) => {
    pending = args;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const a = pending as A;
      pending = null;
      fn(...a);
    }, wait);
  };
  debounced.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  debounced.run = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (pending) {
      const a = pending;
      pending = null;
      fn(...a);
    }
  };
  return debounced;
}

/** Obsidian's own interface language. */
export const getLanguage = (): string => "en";

// --- UI shells (imported at value level by some modules; inert here) -------------

export class Modal {
  app: unknown;
  private els: { container: HTMLElement; modal: HTMLElement; content: HTMLElement } | null = null;
  constructor(app: unknown) {
    this.app = app;
  }
  /** Obsidian's nesting (container > modal > content), built on first use so
   *  node-env tests that never touch it need no DOM. */
  private dom(): { container: HTMLElement; modal: HTMLElement; content: HTMLElement } {
    if (!this.els) {
      const container = document.createElement("div");
      container.className = "modal-container";
      const modal = container.appendChild(document.createElement("div"));
      modal.className = "modal";
      const content = modal.appendChild(document.createElement("div"));
      content.className = "modal-content";
      this.els = { container, modal, content };
    }
    return this.els;
  }
  get containerEl(): HTMLElement {
    return this.dom().container;
  }
  get modalEl(): HTMLElement {
    return this.dom().modal;
  }
  get contentEl(): HTMLElement {
    return this.dom().content;
  }
  open(): void {}
  close(): void {}
  onOpen(): void {}
  onClose(): void {}
}

export class FuzzySuggestModal<T> extends Modal {
  setPlaceholder(_text: string): void {}
  getItems(): T[] {
    return [];
  }
  getItemText(_item: T): string {
    return "";
  }
  onChooseItem(_item: T): void {}
}

export class Menu {
  addItem(_cb: (item: unknown) => void): this {
    return this;
  }
  addSeparator(): this {
    return this;
  }
  onHide(_cb: () => void): void {}
  showAtMouseEvent(_e: unknown): void {}
}

/** Inert button: every setter chains, nothing renders. */
class FakeButtonComponent {
  setButtonText(_text: string): this {
    return this;
  }
  setCta(): this {
    return this;
  }
  onClick(_cb: () => void): this {
    return this;
  }
}

export class Setting {
  private control: HTMLElement | null = null;
  constructor(private el: unknown) {}
  setName(_name: string): this {
    return this;
  }
  setDesc(_desc: string): this {
    return this;
  }
  /** Built on first use, so node-env tests need no DOM. */
  get controlEl(): HTMLElement {
    this.control ??= (this.el as HTMLElement).appendChild(document.createElement("div"));
    return this.control;
  }
  addButton(cb: (b: FakeButtonComponent) => unknown): this {
    cb(new FakeButtonComponent());
    return this;
  }
  then(cb: (s: this) => unknown): this {
    cb(this);
    return this;
  }
}

export function setIcon(_el: unknown, _icon: string): void {}

export function setTooltip(_el: unknown, _tooltip: string): void {}

/** Obsidian's platform modifier check, approximated (Ctrl or Cmd). */
export class Keymap {
  static isModEvent(evt?: { ctrlKey?: boolean; metaKey?: boolean } | null): boolean {
    return !!evt && (!!evt.ctrlKey || !!evt.metaKey);
  }
}

/** Mutable so tests can flip form-factor flags (reset them in afterEach). */
export const Platform = {
  isDesktopApp: true,
  isMobile: false,
  isMobileApp: false,
  isPhone: false,
  isTablet: false,
  isIosApp: false,
  isAndroidApp: false,
};

/** Real Obsidian renders markdown; tests that reach this should stub per-case. */
export const MarkdownRenderer = {
  render: async (
    _app: unknown,
    markdown: string,
    el: { innerHTML?: string },
    _sourcePath: string,
    _component: unknown
  ): Promise<void> => {
    el.innerHTML = markdown;
  },
};

/** Present so `adapter instanceof FileSystemAdapter` is false for the fake
 *  vault's plain-object adapter (pandoc paths stay disabled in tests). */
export class FileSystemAdapter {
  getBasePath(): string {
    return "";
  }
}
