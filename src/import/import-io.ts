/**
 * Writing an import into the vault: a NEW book in a NEW folder, create-only
 * (docs/plans/2026-12-docx-import.md §7; its §13 decisions win).
 *
 * - D1 The source is never touched: this module only sees the plan and the
 *   bytes the reader already took out of it.
 * - D2 A new folder (`<Title> 2` when `<Title>` is taken) and a title no
 *   story has yet (an equal `longform.title` would make the import a "draft"
 *   of that story, gotcha 8; an equal index basename breaks codex scope,
 *   gotcha 14).
 * - D3 Only `vault.createFolder` / `create` / `createBinary`, which refuse an
 *   existing path. Nothing is ever modified, and a rejection stops the run.
 * - D4 Every path is checked against the vault, case-insensitively, before
 *   the first write.
 * - D5 Folder, scenes in manuscript order, images, `Import notes.md`, and the
 *   index note LAST, in one create with its whole frontmatter: until it exists
 *   there is no book, so a crash can't leave a half-listed one. Each scene
 *   note is composed in memory and created in ONE write (not
 *   createSceneFile's two). The store's refreshes are held for the run and
 *   released once the cache has indexed every note written (gotcha 18).
 * - D6 Cancel or failure trashes exactly the paths this run created.
 * - D8 Creating notes only sets the word tracker's baselines (gotcha 5), so
 *   imported words are never "written today".
 * - D12 The chosen status (default `draft`, decision 4) is written only if
 *   the writer hasn't hidden it (gotcha 17).
 * - D13 Vault text isn't localized: titles come from the source.
 * - Decision 9: a device-local journal of the run (`import-journal.ts`).
 *
 * No UI here: results and refusals are data, the dialog words them.
 */

import { App, TAbstractFile, TFolder, stringifyYaml } from "obsidian";
import { FIELDS_KEY } from "../codex/profile-schema";
import { resolveSceneTemplate } from "../outliner/create-scene";
import { newStructureId } from "../outliner/structure";
import { writeDraftToFrontmatter } from "../projects/draft-serialization";
import { markCreatedHere } from "../projects/rename-heal";
import type { MultipleSceneDraft, SeriesInfo } from "../projects/types";
import { SCENE_FIELDS_KEY } from "../scenes/scene-fields";
import { SceneStatus, sceneStatuses } from "../scenes/scene-meta";
import { type StoryForm, storedForm } from "../serial/form";
import type { FolderSettings } from "../settings/folders";
import type { ListOverrideSettings } from "../settings/overridable-lists";
import { parseNote } from "../lib/frontmatter";
import { onDisk } from "../lib/owned-removal-io";
import { applyTemplateVars } from "../lib/template";
import { JournalRecorder, JournalStorage, localJournalStorage } from "./import-journal";
import { formatImportedAt, type ImportedInfo } from "./imported";
import type { ImportNotesInfo } from "./to-markdown";
import {
  IMPORT_NOTES_NAME,
  ImportPaths,
  chooseBookFolder,
  fileNameFor,
  firstClash,
  foldName,
  planImportPaths,
  scenesInOrder,
} from "./plan-paths";
import type { ImportPlan, ReadResult, RenderOptions, RenderedScene } from "./types";

// ---------------------------------------------------------------------------
// Inputs and results

export interface ImportBook {
  /** The book's title (suggested from the source, edited in the dialog). */
  title: string;
  /** Parent folder of the book's folder ("" = vault root). */
  baseFolder: string;
  /** Scene folder, relative to the book folder ("/" = the book folder itself). */
  sceneFolder: string;
  /**
   * The book folder the preview showed (`proposeBookFolder`). When given, the
   * run writes exactly there or refuses (never a silent `<Title> 3`). Absent =
   * chosen at preflight.
   */
  folder?: string;
  /** Default novel (writes nothing). */
  form?: StoryForm;
  series?: SeriesInfo | null;
  /** Status for every imported scene; default `draft` (decision 4). Never written while hidden. */
  status?: SceneStatus;
}

/**
 * Renders paragraphs of the source (a scene's `body`, or a skipped segment's)
 * as Markdown. The dialog passes the renderer bound to its `ReadResult`.
 * Called once per scene and per skipped segment, in manuscript order; the
 * images it links (through `options.imageLink`) are the ones copied.
 */
export type RenderScene = (body: readonly number[], options: RenderOptions) => RenderedScene | Promise<RenderedScene>;

/**
 * Renders the text of `Import notes.md` for `plan` (to-markdown's
 * `renderImportNotes`, which the dialog binds to its `ReadResult` and the
 * splitter's break rule). Called once, before any image is copied: the images
 * it links through `options.imageLink` (on a heading that became a title, or
 * in skipped matter) are copied like a scene's.
 */
export type RenderNotes = (plan: ImportPlan, info: ImportNotesInfo, options: RenderOptions) => string | Promise<string>;

export interface ImportRequest {
  plan: ImportPlan;
  /** What the run needs from the reader's result. */
  read: Pick<ReadResult, "from" | "images">;
  /** The source file's name (D1: the file itself is never touched). */
  source: string;
  book: ImportBook;
  renderScene: RenderScene;
  renderNotes: RenderNotes;
  /** Called after each file is created: `done` of `total` files. */
  onProgress?: (done: number, total: number) => void;
  /** Cancel: checked before every create. Once the index note exists the run is done. */
  signal?: AbortSignal;
}

export interface ImportDeps {
  app: App;
  /** Folder settings (scene template lookup) and the writer's list overrides (hidden statuses). */
  settings: FolderSettings & Partial<ListOverrideSettings>;
  /** Hold the store's refreshes; returns the release (`ProjectStore.holdRefresh`). */
  holdRefresh: () => () => void;
  /** Device-local journal storage; default `window.localStorage` for this vault. */
  journal?: JournalStorage;
  now?: () => number;
  /** Let the UI paint; default a 0 ms window timeout. Called at most every ~16 ms of work. */
  yieldToUi?: () => Promise<void>;
  /** Longest wait for the metadata cache to index the notes written; default scales with their number. */
  indexWaitMs?: number;
}

/** Why a run wrote nothing. */
export type ImportRefusal =
  /** The title leaves no usable file name. */
  | "no-title"
  /** The plan has no scene to write. */
  | "nothing-to-import"
  /** A story already uses this title (`longform.title`, compared case-insensitively). */
  | "title-taken"
  /** Another index note has this basename. */
  | "index-name-taken"
  /** Something already sits at a planned path (any case): the folder, or a file in it. */
  | "path-exists"
  /** Two planned paths collide (a planner bug; caught before writing). */
  | "plan-clash";

export type ImportResult =
  | {
      kind: "created";
      index: string;
      folder: string;
      scenes: number;
      chapters: number;
      images: number;
      words: number;
      /** Every file and folder the run created, creation order. */
      created: string[];
    }
  | { kind: "refused"; code: ImportRefusal; paths: string[] }
  /** Cancelled before the commit point: what it made is in the trash (`left` = couldn't be trashed). */
  | { kind: "cancelled"; trashed: string[]; left: string[] }
  /** A create (or the renderer) failed: what it made is in the trash. */
  | { kind: "failed"; error: unknown; trashed: string[]; left: string[] };

// ---------------------------------------------------------------------------
// Vault lookups (case-insensitive: Windows and macOS fold case)

/**
 * Case-insensitive lookups over the vault's tree, children folded once per
 * folder. Every case variant of every level is followed: a vault on a
 * case-sensitive disk can hold both "Writing" and "WRITING".
 */
class CaseIndex {
  private byFolder = new Map<string, Map<string, TAbstractFile[]>>();

  constructor(private app: App) {}

  /** A file or folder at `path` in any case, or null. */
  find(path: string): TAbstractFile | null {
    if (path === "" || path === "/") return this.app.vault.getRoot();
    const exact = this.app.vault.getAbstractFileByPath(path);
    if (exact) return exact;
    let level: TAbstractFile[] = [this.app.vault.getRoot()];
    for (const segment of path.split("/")) {
      const key = foldName(segment);
      const next: TAbstractFile[] = [];
      for (const node of level) if (node instanceof TFolder) next.push(...(this.children(node).get(key) ?? []));
      if (next.length === 0) return null;
      level = next;
    }
    return level[0];
  }

  private children(folder: TFolder): Map<string, TAbstractFile[]> {
    let map = this.byFolder.get(folder.path);
    if (!map) {
      map = new Map();
      for (const child of folder.children) {
        const key = foldName(child.name);
        const list = map.get(key);
        if (list) list.push(child);
        else map.set(key, [child]);
      }
      this.byFolder.set(folder.path, map);
    }
    return map;
  }
}

/** `path` with each EXISTING level spelled as the vault has it (a base folder typed "writing" for "Writing"). */
function resolveCase(app: App, path: string): string {
  const parts = path.split("/").filter(Boolean);
  let folder: TFolder = app.vault.getRoot();
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const key = foldName(parts[i]);
    const exact = folder.children.find((c) => c instanceof TFolder && c.name === parts[i]);
    const match = exact ?? folder.children.find((c) => c instanceof TFolder && foldName(c.name) === key);
    if (!(match instanceof TFolder)) return [...out, ...parts.slice(i)].join("/");
    out.push(match.name);
    folder = match;
  }
  return out.join("/");
}

/**
 * The book folder the preview should show: `<base>/<Title>`, or `<Title> 2`…
 * when taken in any case, in the vault or on disk. Null when the title leaves
 * no file name.
 */
export async function proposeBookFolder(app: App, baseFolder: string, title: string): Promise<string | null> {
  const name = fileNameFor(title);
  if (!name) return null;
  const base = resolveCase(app, baseFolder.trim().replace(/^\/+|\/+$/g, ""));
  const index = new CaseIndex(app);
  // The vault's tree answers synchronously; the disk is asked about the
  // candidate it settles on, and a "yes" there moves on to the next number.
  const onDisk = new Set<string>();
  for (;;) {
    const candidate = chooseBookFolder(base, name, (p) => onDisk.has(p) || index.find(p) !== null);
    if (!(await app.vault.adapter.exists(candidate))) return candidate;
    onDisk.add(candidate);
  }
}

// ---------------------------------------------------------------------------
// Preflight (D2, D4): nothing is written unless every check passes

export type PreflightResult =
  | {
      ok: true;
      paths: ImportPaths;
      /** Missing base-folder levels the run creates before the book folder, parents first. */
      ancestors: string[];
    }
  | { ok: false; code: ImportRefusal; paths: string[] };

/** The longform title of each index note in the vault, and its path (cheap: the metadata cache). */
function existingStories(app: App): { path: string; basename: string; title: string }[] {
  const out: { path: string; basename: string; title: string }[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tames Obsidian's `any` frontmatter
    const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    if (!fm || !("longform" in fm)) continue;
    const lf = fm["longform"];
    const title = lf && typeof lf === "object" ? (lf as Record<string, unknown>)["title"] : undefined;
    out.push({ path: file.path, basename: file.basename, title: typeof title === "string" ? title : file.basename });
  }
  return out;
}

/**
 * Every check a run makes before its first write, for the dialog to show
 * ahead of the click (the vault can change in between: the run checks again).
 */
export async function preflightImport(
  app: App,
  req: Pick<ImportRequest, "plan" | "book"> & { read: Pick<ReadResult, "images"> }
): Promise<PreflightResult> {
  const { book, plan } = req;
  const name = fileNameFor(book.title);
  if (!name) return { ok: false, code: "no-title", paths: [] };
  if (scenesInOrder(plan).length === 0) return { ok: false, code: "nothing-to-import", paths: [] };

  const stories = existingStories(app);
  const sameTitle = stories.filter((s) => foldName(s.title) === foldName(name)).map((s) => s.path);
  if (sameTitle.length) return { ok: false, code: "title-taken", paths: sameTitle };
  const sameName = stories.filter((s) => foldName(s.basename) === foldName(name)).map((s) => s.path);
  if (sameName.length) return { ok: false, code: "index-name-taken", paths: sameName };

  const folder = book.folder !== undefined ? book.folder.replace(/^\/+|\/+$/g, "") : await proposeBookFolder(app, book.baseFolder, book.title);
  if (!folder) return { ok: false, code: "no-title", paths: [] };

  const images = [...req.read.images].map(([key, img]) => ({ key, name: img.name }));
  const paths = planImportPaths({ plan, title: book.title, folder, sceneFolder: book.sceneFolder, images });
  const clash = firstClash([...paths.folders, ...paths.files]);
  if (clash) return { ok: false, code: "plan-clash", paths: [clash] };

  // D4: every planned path, in any case. The book folder must not exist at
  // all (D2), so a hit on any path inside it shows up as the folder too.
  const index = new CaseIndex(app);
  const existing: string[] = [];
  for (const path of [...paths.folders, ...paths.files]) {
    if (index.find(path)) existing.push(path);
  }
  for (const path of paths.folders) {
    if (!existing.includes(path) && (await app.vault.adapter.exists(path))) existing.push(path);
  }
  if (existing.length) return { ok: false, code: "path-exists", paths: existing };

  // Base-folder levels that don't exist yet are created (and journaled) too.
  // One that exists as a FILE can't hold the book.
  const ancestors: string[] = [];
  const levels = folder.split("/").slice(0, -1);
  for (let i = 1; i <= levels.length; i++) {
    const path = levels.slice(0, i).join("/");
    const hit = index.find(path);
    if (hit instanceof TFolder) continue;
    if (hit) return { ok: false, code: "path-exists", paths: [path] };
    ancestors.push(path);
  }
  return { ok: true, paths, ancestors };
}

// ---------------------------------------------------------------------------
// Composing notes in memory (one create each)

/** The scene template's frontmatter, parsed once; `{{title}}` is filled per scene. */
export interface SceneTemplate {
  frontmatter: Record<string, unknown> | null;
}

function fillTitle(value: unknown, title: string): unknown {
  if (typeof value === "string") return applyTemplateVars(value, { title });
  if (Array.isArray(value)) return value.map((v) => fillTitle(v, title));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = fillTitle(v, title);
    return out;
  }
  return value;
}

/**
 * A scene note's whole text: the template's frontmatter (`{{title}}` filled,
 * its field definitions dropped) with `chapter`/`act`/`status` set, then the
 * prose in place of the template's body (as Split scene does). A chapterless
 * scene carries no `chapter`/`act` even when the template has them.
 */
export function composeSceneNote(
  template: SceneTemplate,
  title: string,
  meta: { chapter?: string; act?: string; status?: SceneStatus },
  prose: string
): string {
  const fm = (template.frontmatter ? fillTitle(template.frontmatter, title) : {}) as Record<string, unknown>;
  delete fm[SCENE_FIELDS_KEY];
  delete fm[FIELDS_KEY];
  for (const key of ["chapter", "act"] as const) {
    const value = meta[key];
    if (value) fm[key] = value;
    else delete fm[key];
  }
  if (meta.status) fm["status"] = meta.status;
  // The renderer's Markdown has no final newline; a note's text ends with one.
  const body = prose && !prose.endsWith("\n") ? `${prose}\n` : prose;
  if (Object.keys(fm).length > 0) return `---\n${stringifyYaml(fm)}---\n${body}`;
  // No properties: a body that opens with a `---` divider gets an empty block
  // in front, so its first passage is never read as properties.
  return /^---\r?\n/.test(body) ? `---\n---\n${body}` : body;
}

export interface IndexNoteInput {
  paths: ImportPaths;
  form?: StoryForm;
  series?: SeriesInfo | null;
  imported: ImportedInfo;
  /** Id factory (default `newStructureId`); ids are de-duplicated either way. */
  mintId?: () => string;
}

/**
 * The index note's whole text, frontmatter only: the `longform` block
 * (Longform-compatible, via `writeDraftToFrontmatter`) and the `inkswell`
 * block with the outline (acts, chapters with `firstScene` on every one so
 * same-named chapters stay apart, gotcha 21), form, series and `imported`.
 */
export function composeIndexNote(input: IndexNoteInput): string {
  const { paths } = input;
  const mint = input.mintId ?? newStructureId;
  const used = new Set<string>();
  const freshId = (): string => {
    let id = mint();
    // Ids minted in one millisecond share their time part; the random part
    // alone repeats within a few thousand chapters.
    while (used.has(id)) id = `${mint()}${used.size.toString(36)}`;
    used.add(id);
    return id;
  };
  const draft: MultipleSceneDraft = {
    format: "scenes",
    title: paths.name,
    titleInFrontmatter: true,
    draftTitle: null,
    workflow: null,
    sceneFolder: paths.sceneFolderSetting,
    scenes: paths.scenes.map((s) => ({ title: s.title, indent: 0 })),
    // Import notes sits beside the scenes when the scene folder is the book folder.
    ignoredFiles: paths.sceneFolder === paths.folder ? [IMPORT_NOTES_NAME] : [],
    sceneTemplate: null,
  };
  const fm: Record<string, unknown> = {};
  writeDraftToFrontmatter(fm, draft);

  const inkswell: Record<string, unknown> = {};
  const form = storedForm(input.form ?? "novel");
  if (form) inkswell["form"] = form;
  const seriesName = input.series?.name.trim();
  if (input.series && seriesName) {
    inkswell["series"] = input.series.order != null ? { name: seriesName, order: input.series.order } : { name: seriesName };
  }
  const actIds = paths.acts.map(() => freshId());
  if (paths.acts.length) inkswell["acts"] = paths.acts.map((title, i) => ({ id: actIds[i], title }));
  if (paths.chapters.length) {
    inkswell["chapters"] = paths.chapters.map((c) => ({
      id: freshId(),
      title: c.title,
      ...(c.act !== undefined ? { actId: actIds[c.act] } : {}),
      firstScene: c.firstScene,
    }));
  }
  const { from, source, started, at } = input.imported;
  inkswell["imported"] = { from, source, started, at };
  fm["inkswell"] = inkswell;
  return `---\n${stringifyYaml(fm)}---\n`;
}

async function readSceneTemplate(deps: ImportDeps): Promise<SceneTemplate> {
  const file = resolveSceneTemplate(deps.app, deps.settings, { sceneTemplate: null });
  if (!file) return { frontmatter: null };
  const { data, frontmatter } = parseNote(await deps.app.vault.cachedRead(file));
  return { frontmatter: frontmatter ? data : null };
}

/** The status to write: the chosen one (default `draft`) unless the writer hid it. */
export function importStatus(chosen: SceneStatus | undefined, settings: Partial<ListOverrideSettings>): SceneStatus | undefined {
  const status = chosen ?? "draft";
  const visible = sceneStatuses(settings.listOverrides?.["scene.status"]).some((s) => s.id === status && !s.hidden);
  return visible ? status : undefined;
}

const pad = (n: number): string => String(n).padStart(2, "0");
/** Local `YYYY-MM-DDTHH:mm` (Import notes shows it with a space). */
const localStamp = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const toArrayBuffer = (data: Uint8Array): ArrayBuffer =>
  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;

class Cancelled extends Error {
  constructor() {
    super("Import cancelled");
    this.name = "Cancelled";
  }
}

// ---------------------------------------------------------------------------
// The run

/**
 * Write the import as a new book. Never throws: a refusal writes nothing, and
 * a failure or cancel trashes what the run created before returning.
 */
export async function runImport(deps: ImportDeps, req: ImportRequest): Promise<ImportResult> {
  const { app } = deps;
  const now = deps.now ?? (() => Date.now());
  const yieldToUi = deps.yieldToUi ?? (() => new Promise<void>((resolve) => window.setTimeout(resolve, 0)));

  const pre = await preflightImport(app, req);
  if (!pre.ok) return { kind: "refused", code: pre.code, paths: pre.paths };
  const { paths, ancestors } = pre;
  const status = importStatus(req.book.status, deps.settings);
  const template = await readSceneTemplate(deps);

  const startedAt = now();
  const storage = deps.journal ?? localJournalStorage(app.vault.getName());
  const rel = (p: string): string => p.slice(paths.folder.length + 1);
  const journal = new JournalRecorder(
    storage,
    {
      folder: paths.folder,
      root: ancestors[0] ?? paths.folder,
      folders: [...ancestors, ...paths.folders],
      files: paths.files.map(rel),
      index: rel(paths.index),
      startedAt,
    },
    now
  );
  journal.start();

  const created: string[] = [];
  const total = paths.files.length;
  let done = 0;
  let lastYield = now();
  const step = async (): Promise<void> => {
    done++;
    req.onProgress?.(done, total);
    journal.progress(done);
    if (now() - lastYield >= 16) {
      await yieldToUi();
      lastYield = now();
    }
  };
  const checkCancel = (): void => {
    if (req.signal?.aborted) throw new Cancelled();
  };

  // Release the hold only once the cache has indexed every note written: the
  // store's one refresh at release decides by mtime (gotcha 18).
  const unindexed = new Set<string>();
  let allIndexed: (() => void) | null = null;
  const ref = app.metadataCache.on("changed", (file) => {
    if (!unindexed.delete(file.path) || unindexed.size > 0) return;
    allIndexed?.();
  });
  const createNote = async (path: string, text: string): Promise<void> => {
    unindexed.add(path);
    try {
      await app.vault.create(path, text);
    } catch (error) {
      unindexed.delete(path);
      throw error;
    }
    created.push(path);
  };

  const release = deps.holdRefresh();
  let result: ImportResult | null = null;
  try {
    const createFolder = async (path: string): Promise<void> => {
      checkCancel();
      await app.vault.createFolder(path);
      created.push(path);
    };
    // The Images folder is made with the first image copied: often none is (an
    // ornament used as a scene break). Unless the writer put the scenes in it.
    const lateImages = `${paths.sceneFolder}/`.startsWith(`${paths.imagesFolder}/`) ? null : paths.imagesFolder;
    for (const path of [...ancestors, ...paths.folders]) {
      if (path !== lateImages) await createFolder(path);
    }

    const imageByKey = new Map(paths.images.map((i) => [i.key, i.path]));
    const linked = new Set<string>();
    const options: RenderOptions = {
      comments: req.plan.rules.comments,
      imageLink: (key) => {
        linked.add(key);
        return imageByKey.get(key) ?? key;
      },
    };

    let words = 0;
    for (const planned of paths.scenes) {
      checkCancel();
      const rendered = await req.renderScene(planned.scene.body, options);
      words += planned.scene.words;
      const chapter = planned.chapter === undefined ? undefined : paths.chapters[planned.chapter];
      const act = chapter?.act === undefined ? undefined : paths.acts[chapter.act];
      const text = composeSceneNote(template, planned.title, { chapter: chapter?.title, act, status }, rendered.markdown);
      await createNote(planned.path, text);
      await step();
    }

    // Import notes (D7: skipped front/back matter verbatim, what hung on a
    // title, the counts) is rendered before the images are copied, so an
    // image only it links is copied too; it's written after them (D5 order).
    const at = new Date(now());
    checkCancel();
    const notesText = await req.renderNotes(req.plan, { sourceName: req.source, at: localStamp(at) }, options);

    // Only images some text links are copied (an ornament used as a scene break isn't).
    let imageCount = 0;
    for (const image of paths.images) {
      const data = req.read.images.get(image.key)?.data;
      if (linked.has(image.key) && data) {
        if (imageCount === 0 && lateImages) await createFolder(lateImages);
        checkCancel();
        await app.vault.createBinary(image.path, toArrayBuffer(data));
        created.push(image.path);
        imageCount++;
      }
      await step();
    }

    checkCancel();
    await createNote(paths.importNotes, notesText);
    await step();

    // The commit point (D5): the index, last, in one create.
    checkCancel();
    const indexText = composeIndexNote({
      paths,
      form: req.book.form,
      series: req.book.series,
      imported: {
        from: req.read.from,
        source: req.source,
        started: formatImportedAt(new Date(startedAt)),
        at: formatImportedAt(at),
      },
    });
    markCreatedHere(paths.index);
    await createNote(paths.index, indexText);
    result = {
      kind: "created",
      index: paths.index,
      folder: paths.folder,
      scenes: paths.scenes.length,
      chapters: paths.chapters.length,
      images: imageCount,
      words,
      created,
    };
    journal.clear();
    await step();

    await waitForIndexing(unindexed, deps.indexWaitMs ?? Math.min(15000, 3000 + 5 * paths.files.length), (fn) => {
      allIndexed = fn;
    });
    return result;
  } catch (error) {
    // Past the commit point the book exists: a later failure (a progress
    // callback, say) must not take it away.
    if (result) return result;
    const { trashed, left } = await trashCreated(app, created);
    if (left.length === 0) journal.clear();
    return error instanceof Cancelled ? { kind: "cancelled", trashed, left } : { kind: "failed", error, trashed, left };
  } finally {
    app.metadataCache.offref(ref);
    release();
  }
}

/** Resolve once every path in `pending` is indexed, or after `timeoutMs`. */
async function waitForIndexing(
  pending: Set<string>,
  timeoutMs: number,
  onAllIndexed: (fn: () => void) => void
): Promise<void> {
  if (pending.size === 0) return;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    onAllIndexed(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * D6: move to the trash exactly what this run created. A folder it made that
 * holds nothing else goes in one move: file by file, a long book cancelled
 * late took minutes and left thousands of items in the system trash. With
 * anything else in it, its files go one by one, newest first, and it stays.
 */
async function trashCreated(app: App, created: readonly string[]): Promise<{ trashed: string[]; left: string[] }> {
  const trashed: string[] = [];
  const left: string[] = [];
  const gone = new Set<string>();
  const made = new Set(created);
  // Parents come before what's in them, so the topmost folder is tried first.
  for (const path of created) {
    if (gone.has(path)) continue;
    const dir = app.vault.getAbstractFileByPath(path);
    if (!(dir instanceof TFolder)) continue;
    const held = await onDisk(app, path);
    if (!held || ![...held.files, ...held.folders].every((p) => made.has(p))) continue;
    try {
      await app.fileManager.trashFile(dir);
    } catch {
      continue; // file by file below
    }
    for (const p of created) if (p === path || p.startsWith(`${path}/`)) gone.add(p);
  }
  for (const path of [...created].reverse()) {
    if (gone.has(path)) {
      trashed.push(path);
      continue;
    }
    const f = app.vault.getAbstractFileByPath(path);
    if (!f) continue;
    if (f instanceof TFolder) {
      const held = f.children.length > 0 ? null : await onDisk(app, path);
      if (!held || held.files.length > 0 || held.folders.length > 0) {
        left.push(path);
        continue;
      }
    }
    try {
      await app.fileManager.trashFile(f);
      trashed.push(path);
    } catch {
      left.push(path);
    }
  }
  return { trashed, left };
}
