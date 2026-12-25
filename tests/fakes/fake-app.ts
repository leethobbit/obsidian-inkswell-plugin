/**
 * In-memory Obsidian App fake: a vault over a Map<path, content> plus the
 * metadataCache / fileManager surfaces the impure src modules use. Built on the
 * classes in ./obsidian (the module vitest aliases `obsidian` to), so
 * `instanceof TFile` checks inside src code hold.
 *
 * Fidelity notes (the parts that MUST match Obsidian for the tests to mean
 * anything):
 *  - `fileManager.processFrontMatter` parses the YAML block, hands the object to
 *    the callback, and reserializes ONLY the frontmatter — the body after the
 *    closing fence is reattached byte-for-byte. That is the contract the
 *    "never touch scene bodies" invariant tests rely on.
 *  - `vault.process` is an atomic string transform (read→fn→write with no
 *    interleaving await), like the real API.
 *  - vault mutations fire the same events the ProjectStore subscribes to
 *    (`modify`/`rename`/`create`/`delete` + metadataCache `changed`).
 */

import type { App, TFile as ObsidianTFile } from "obsidian";
import { TAbstractFile, TFile, TFolder, parseYaml, stringifyYaml } from "./obsidian";

type Handler = (...args: unknown[]) => void;

class Emitter {
  private handlers = new Map<string, Set<Handler>>();

  on(name: string, cb: Handler): { detach: () => void } {
    let set = this.handlers.get(name);
    if (!set) {
      set = new Set();
      this.handlers.set(name, set);
    }
    set.add(cb);
    return { detach: () => set.delete(cb) };
  }

  trigger(name: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(name) ?? []) cb(...args);
  }

  /** Obsidian's unsubscribe for a ref returned by `on`. */
  offref(ref: { detach: () => void }): void {
    ref.detach();
  }
}

/**
 * Obsidian 1.15.1's frontmatter fence finder (`no()` in the app bundle), ported
 * as-is: `---` + newline at offset 0, closed by the first later `---` that sits
 * at a line start and is followed by a newline or the end. NO YAML check: a
 * body-leading `---` scene divider is a "block" to Obsidian's writer.
 */
function obsidianFence(
  o: string
): { exists: boolean; frontmatter: string; from: number; to: number; contentStart: number } {
  const none = { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
  const open = /^---(\r?\n)/g;
  if (!open.exec(o)) return none;
  const e = open.lastIndex;
  const close = /---(\r?\n|$)/g;
  close.lastIndex = e;
  let i = close.exec(o);
  while (i && o.charAt(i.index - 1) !== "\n") i = close.exec(o);
  if (!i) return none;
  return { exists: true, frontmatter: o.slice(e, i.index), from: e, to: i.index, contentStart: close.lastIndex };
}

/** Obsidian 1.15.1's `O4` (processFrontMatter's transform), ported as-is. */
function obsidianO4(o: string, fn: (fm: Record<string, unknown>) => void): string {
  const e = obsidianFence(o);
  let i: unknown = e.exists ? parseYaml(e.frontmatter) : {};
  if (!i || typeof i !== "object") i = {};
  const fm = i as Record<string, unknown>;
  fn(fm);
  if (Object.keys(fm).length === 0) return e.exists ? o.slice(e.contentStart) : o;
  const r = stringifyYaml(fm);
  return e.exists ? o.slice(0, e.from) + r + o.slice(e.to) : `---\n${r}---\n${o}`;
}

export class FakeVault extends Emitter {
  private contents = new Map<string, string>();
  private nodes = new Map<string, TAbstractFile>();
  private root: TFolder;
  /** Monotonic clock for stat.mtime — every write bumps it (mtime caches rely on it). */
  private tick = 1;

  /**
   * Wall clock for new stamps (tests that compare mtimes with real times set
   * it). Stamps stay strictly increasing either way: the parse caches key on
   * mtime, so two writes must never share one.
   */
  clock: (() => number) | null = null;

  private stamp(): number {
    this.tick = this.clock ? Math.max(this.clock(), this.tick + 1) : this.tick + 1;
    return this.tick;
  }

  /**
   * Not a FileSystemAdapter instance → pandoc/vaultHasFilesystem stay false.
   * `exists` answers like a case-INSENSITIVE disk (Windows, macOS), unless
   * `sensitive` forces an exact match (the real `DataAdapter.exists`).
   */
  adapter = {
    exists: async (path: string, sensitive = false): Promise<boolean> => {
      if (path === "" || path === "/") return true;
      if (sensitive) return this.nodes.has(path);
      const key = path.toLowerCase();
      for (const p of this.nodes.keys()) if (p.toLowerCase() === key) return true;
      return false;
    },
    /** One folder's direct children, by full path (the real `DataAdapter.list`). */
    list: async (path: string): Promise<{ files: string[]; folders: string[] }> => {
      const dir = this.nodes.get(path);
      if (!(dir instanceof TFolder)) throw new Error(`ENOENT: no such folder: ${path}`);
      return {
        files: dir.children.filter((c) => !(c instanceof TFolder)).map((c) => c.path),
        folders: dir.children.filter((c) => c instanceof TFolder).map((c) => c.path),
      };
    },
    /** The disk's own time; `diskTime` sets one Obsidian hasn't noticed. */
    stat: async (path: string): Promise<{ type: "file" | "folder"; mtime: number; ctime: number; size: number } | null> => {
      const node = this.nodes.get(path);
      if (!node) return null;
      if (!(node instanceof TFile)) return { type: "folder", mtime: 0, ctime: 0, size: 0 };
      return { type: "file", ...node.stat, mtime: this.diskTime.get(path) ?? node.stat.mtime };
    },
  };
  /** Files another app wrote behind Obsidian's back (path → mtime on disk). */
  diskTime = new Map<string, number>();

  constructor() {
    super();
    this.root = new TFolder();
    this.root.path = "/";
    this.root.name = "";
    this.nodes.set("/", this.root);
  }

  // -- helpers -----------------------------------------------------------------

  private folderAt(path: string): TFolder {
    if (path === "" || path === "/") return this.root;
    const existing = this.nodes.get(path);
    if (existing instanceof TFolder) return existing;
    if (existing) throw new Error(`Not a folder: ${path}`);
    const parent = this.folderAt(parentOf(path));
    const folder = new TFolder();
    folder.path = path;
    folder.name = path.slice(path.lastIndexOf("/") + 1);
    folder.parent = parent;
    parent.children.push(folder);
    this.nodes.set(path, folder);
    return folder;
  }

  private newFile(path: string): TFile {
    const parent = this.folderAt(parentOf(path));
    const file = new TFile();
    setFileFields(file, path);
    file.stat.ctime = file.stat.mtime = this.stamp();
    file.parent = parent;
    parent.children.push(file);
    this.nodes.set(path, file);
    return file;
  }

  /** Seed a file without firing events (initial vault state). */
  seed(path: string, content: string): TFile {
    if (this.nodes.has(path)) throw new Error(`Duplicate seed: ${path}`);
    const file = this.newFile(path);
    this.contents.set(path, content);
    return file;
  }

  /** Raw bytes currently stored for a path (for byte-identity assertions). */
  raw(path: string): string | undefined {
    return this.contents.get(path);
  }

  // -- Vault API surface ---------------------------------------------------------

  getAbstractFileByPath(path: string): TAbstractFile | null {
    if (path === "" || path === "/") return this.root;
    return this.nodes.get(path) ?? null;
  }

  getRoot(): TFolder {
    return this.root;
  }

  getMarkdownFiles(): TFile[] {
    return [...this.nodes.values()].filter(
      (n): n is TFile => n instanceof TFile && n.extension === "md"
    );
  }

  getFiles(): TFile[] {
    return [...this.nodes.values()].filter((n): n is TFile => n instanceof TFile);
  }

  async read(file: TFile): Promise<string> {
    const c = this.contents.get(file.path);
    if (c === undefined) throw new Error(`File not found: ${file.path}`);
    return c;
  }

  async cachedRead(file: TFile): Promise<string> {
    return this.read(file);
  }

  async create(path: string, content: string): Promise<TFile> {
    if (this.nodes.has(path)) throw new Error(`File already exists: ${path}`);
    const file = this.newFile(path);
    this.contents.set(path, content);
    this.trigger("create", file);
    return file;
  }

  /** Like the real API: throws when anything already sits at `path`
   *  ("@throws Error if folder already exists"); missing parents are made. */
  async createFolder(path: string): Promise<TFolder> {
    if (this.nodes.has(path)) throw new Error(`Folder already exists: ${path}`);
    return this.folderAt(path);
  }

  /** Binary files keep their bytes in `bins` (read back via `readBinary` /
   *  `binary()`); their text content is a "<binary>" marker. */
  private bins = new Map<string, Uint8Array>();

  async createBinary(path: string, data: ArrayBuffer): Promise<TFile> {
    if (this.nodes.has(path)) throw new Error(`File already exists: ${path}`);
    const file = this.newFile(path);
    this.contents.set(path, "<binary>");
    this.bins.set(path, new Uint8Array(data.slice(0)));
    this.trigger("create", file);
    return file;
  }

  async modifyBinary(file: TFile, data: ArrayBuffer): Promise<void> {
    if (!this.contents.has(file.path)) throw new Error(`File not found: ${file.path}`);
    this.contents.set(file.path, "<binary>");
    this.bins.set(file.path, new Uint8Array(data.slice(0)));
    file.stat.mtime = this.stamp();
    this.trigger("modify", file);
  }

  /** A text file reads back as its UTF-8 bytes; a binary one as stored. */
  async readBinary(file: TFile): Promise<ArrayBuffer> {
    const bin = this.bins.get(file.path);
    if (bin) return bin.slice().buffer;
    const c = this.contents.get(file.path);
    if (c === undefined) throw new Error(`File not found: ${file.path}`);
    return new TextEncoder().encode(c).buffer;
  }

  /** Seed or inspect raw bytes (tests). */
  setBinary(path: string, data: Uint8Array): void {
    if (!this.nodes.has(path)) this.newFile(path);
    this.contents.set(path, "<binary>");
    this.bins.set(path, data.slice());
  }
  binary(path: string): Uint8Array | undefined {
    return this.bins.get(path);
  }

  getResourcePath(file: TFile): string {
    return `app://fake/${file.path}?${file.stat.mtime}`;
  }

  /**
   * Like real Obsidian (measured live, #64): `modify` on a TFile whose note was
   * deleted does NOT throw — it RECREATES the note at that path (a new file, so
   * a "create" event). That's a resurrection hazard for code holding a stale
   * TFile across an await; `process` and `processFrontMatter` read first and
   * throw on a missing note, which is why scene writes use them.
   */
  async modify(file: TFile, content: string): Promise<void> {
    if (!this.contents.has(file.path)) {
      const recreated = this.newFile(file.path);
      this.contents.set(file.path, content);
      this.trigger("create", recreated);
      return;
    }
    this.contents.set(file.path, content);
    this.bins.delete(file.path);
    file.stat.mtime = this.stamp();
    this.trigger("modify", file);
  }

  /** The vault's folder name (real API). */
  getName(): string {
    return "fake-vault";
  }

  /** The config folder (real API; `.obsidian` unless the user renamed it). */
  configDir = ".obsidian";

  /** Real `process` runs on the adapter's serial queue: one read → fn → write at
   *  a time, so two calls from the same pre-state both land. */
  private processChain: Promise<unknown> = Promise.resolve();

  /** Obsidian 1.15.1: queued, and an unchanged result is NOT written (no
   *  modify event, mtime kept). */
  process(file: TFile, fn: (data: string) => string): Promise<string> {
    const run = this.processChain.then(async () => {
      const current = await this.read(file);
      const next = fn(current);
      if (next === current) return current;
      await this.modify(file, next);
      return next;
    });
    this.processChain = run.catch(() => {});
    return run;
  }

  async rename(file: TAbstractFile, newPath: string): Promise<void> {
    const oldPath = file.path;
    const content = this.contents.get(oldPath);
    if (!(file instanceof TFile) || content === undefined) {
      throw new Error(`Cannot rename: ${oldPath}`);
    }
    const bin = this.bins.get(oldPath);
    this.bins.delete(oldPath);
    if (bin) this.bins.set(newPath, bin);
    this.contents.delete(oldPath);
    this.nodes.delete(oldPath);
    const oldParent = file.parent;
    if (oldParent) oldParent.children = oldParent.children.filter((c) => c !== file);

    setFileFields(file, newPath);
    const parent = this.folderAt(parentOf(newPath));
    file.parent = parent;
    parent.children.push(file);
    this.nodes.set(newPath, file);
    this.contents.set(newPath, content);
    this.trigger("rename", file, oldPath);
  }

  async delete(file: TAbstractFile): Promise<void> {
    this.removeNode(file);
    this.trigger("delete", file);
  }

  private removeNode(file: TAbstractFile): void {
    // A folder goes with everything in it, like the real vault.
    if (file instanceof TFolder) for (const child of [...file.children]) this.removeNode(child);
    this.contents.delete(file.path);
    this.bins.delete(file.path);
    this.nodes.delete(file.path);
    if (file.parent) file.parent.children = file.parent.children.filter((c) => c !== file);
  }

  /** internal — used by the fileManager's trashFile */
  _trash(file: TAbstractFile): void {
    this.removeNode(file);
    this.trigger("delete", file);
  }
}

class FakeMetadataCache extends Emitter {
  constructor(private vault: FakeVault) {
    super();
  }

  getFileCache(
    file: TFile
  ): { frontmatter?: Record<string, unknown>; sections?: { type: string }[] } | null {
    const content = this.vault.raw(file.path);
    if (content === undefined) return null;
    const fence = obsidianFence(content);
    if (!fence.exists) return {};
    // As measured in Obsidian: a block that won't parse loses `frontmatter`
    // but is still typed as a `yaml` section.
    const sections = [{ type: "yaml" }];
    try {
      const parsed = parseYaml(fence.frontmatter);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? { frontmatter: parsed as Record<string, unknown>, sections }
        : { sections };
    } catch {
      return { sections };
    }
  }

  /**
   * Link resolution, simplified: an exact path, else `<linkpath>.md`, else the
   * unique file whose name or basename matches (Obsidian's shortest-path rule).
   */
  getFirstLinkpathDest(linkpath: string, _sourcePath: string): TFile | null {
    const exact = this.vault.getAbstractFileByPath(linkpath);
    if (exact instanceof TFile) return exact;
    const md = this.vault.getAbstractFileByPath(`${linkpath}.md`);
    if (md instanceof TFile) return md;
    const key = linkpath.toLowerCase();
    return (
      this.vault
        .getFiles()
        .find((f) => f.name.toLowerCase() === key || f.basename.toLowerCase() === key) ?? null
    );
  }

  /** The shortest link text: the basename when it's unique, else the path (no `.md`). */
  fileToLinktext(file: TFile, _sourcePath: string, omitMdExtension = true): string {
    const same = this.vault.getFiles().filter((f) => f.basename.toLowerCase() === file.basename.toLowerCase());
    const text = same.length === 1 ? file.basename : file.path.replace(/\.md$/, "");
    return omitMdExtension || file.extension !== "md" ? text : `${text}.md`;
  }
}

class FakeFileManager {
  /** Paths moved to trash (recoverable-delete assertions). */
  trashed: string[] = [];
  constructor(private vault: FakeVault) {}

  /** Real: `vault.process(file, text => O4(text, fn))`, so it shares the vault's
   *  queue. Kept so tests can still drive the REAL writer's behaviour (fixtures,
   *  audit repros); Inkswell itself writes through lib/frontmatter's
   *  writeFrontmatter. */
  async processFrontMatter(
    file: TFile,
    fn: (fm: Record<string, unknown>) => void
  ): Promise<void> {
    if (file.extension !== "md") return;
    await this.vault.process(file, (o) => obsidianO4(o, fn));
  }


  async trashFile(file: TAbstractFile): Promise<void> {
    this.trashed.push(file.path);
    this.vault._trash(file);
  }

  /** Attachment placement, simplified: beside the source note, deduped with " 1", " 2"… */
  async getAvailablePathForAttachment(filename: string, sourcePath = ""): Promise<string> {
    const folder = parentOf(sourcePath);
    const dot = filename.lastIndexOf(".");
    const stem = dot < 0 ? filename : filename.slice(0, dot);
    const ext = dot < 0 ? "" : filename.slice(dot);
    for (let n = 0; ; n++) {
      const name = n === 0 ? `${stem}${ext}` : `${stem} ${n}${ext}`;
      const path = folder ? `${folder}/${name}` : name;
      if (!this.vault.getAbstractFileByPath(path)) return path;
    }
  }
}

export class FakeApp {
  vault = new FakeVault();
  metadataCache = new FakeMetadataCache(this.vault);
  fileManager = new FakeFileManager(this.vault);
  workspace = {
    getActiveFile: (): TFile | null => null,
    on: (): { detach: () => void } => ({ detach: () => {} }),
  };

  constructor(seed: Record<string, string> = {}) {
    for (const [path, content] of Object.entries(seed)) this.vault.seed(path, content);
    // Vault edits invalidate metadata like the real app: modify → cache "changed".
    this.vault.on("modify", (file) => this.metadataCache.trigger("changed", file));
    // A new note is indexed too (the real cache fires "changed" once it has
    // parsed it). Binary files have no metadata.
    this.vault.on("create", (file) => {
      if (file instanceof TFile && file.extension === "md") this.metadataCache.trigger("changed", file);
    });
  }

  /** This fake, typed as the real App for passing into src functions. */
  asApp(): App {
    return this as unknown as App;
  }

  /** The seeded/created TFile at a path (throws when missing — test bug). */
  file(path: string): ObsidianTFile {
    const f = this.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(`No file at: ${path}`);
    return f as unknown as ObsidianTFile;
  }
}

/** Let queued microtasks/timers (store refresh coalescing, void async handlers) drain. */
export async function flushAsync(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function setFileFields(file: TFile, path: string): void {
  file.path = path;
  file.name = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.name.lastIndexOf(".");
  file.basename = dot < 0 ? file.name : file.name.slice(0, dot);
  file.extension = dot < 0 ? "" : file.name.slice(dot + 1);
}
